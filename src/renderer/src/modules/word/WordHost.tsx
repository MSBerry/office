/**
 * 第三期文字文档宿主（W1 + W2 + W3 高阶编辑工具）：
 * - 基于 Tiptap + ProseMirror 3.35.3（MIT），按需懒加载、每文档独立实例与撤销栈；
 * - W2：16 档中文字号、行距、首行缩进 2 字符、上下标、超链接弹窗、页眉/页脚实时编辑、表格上下文工具条；
 * - W3：可折叠标题大纲侧栏、全文查找与替换（含区分大小写与单事务可撤销全部替换）、格式刷、
 *   详细字数/中文字/英文词/段落统计，以及导出 Markdown / 纯文本入口。
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import type { Node as PmNode } from '@tiptap/pm/model';
import { undoDepth } from '@tiptap/pm/history';
import StarterKit from '@tiptap/starter-kit';
import TextAlign from '@tiptap/extension-text-align';
import { Color, FontFamily, TextStyle } from '@tiptap/extension-text-style';
import Highlight from '@tiptap/extension-highlight';
import { Table, TableRow } from '@tiptap/extension-table';
import Image from '@tiptap/extension-image';
import { CharacterCount } from '@tiptap/extensions';
import { CHINESE_FONT_SIZE_PT, type KaijuanDocAst } from '@shared/word.ts';
import type { TabItem } from '@renderer/shell/tabs.ts';
import {
  computeWordStats,
  countDocParagraphs,
  extractOutlineFromDoc,
  type OutlineHeadingItem,
  type WordDocStats,
} from './doc-tools.ts';
import {
  FontSize,
  ParagraphLayout,
  SEARCH_PLUGIN_KEY,
  ShadedTableCell,
  ShadedTableHeader,
  SubscriptMark,
  SuperscriptMark,
  WordSearchHighlight,
} from './extensions.ts';
import './word.css';

export interface WordDocumentEntry {
  docId: string;
  initialHtml: string;
  baseAst: KaijuanDocAst;
}

export interface WordHostHandle {
  openDocument(docId: string, html: string, ast: KaijuanDocAst): void;
  updateBaseAst(docId: string, ast: KaijuanDocAst): void;
  disposeDocument(docId: string): void;
  snapshotDocument(docId: string): { html: string; ast: KaijuanDocAst } | undefined;
  openFind(withReplace?: boolean): void;
}

interface WordHostProps {
  visible: boolean;
  activeTab: TabItem | undefined;
  onReady(): void;
  onDirtyChange(docId: string, dirty: boolean): void;
  onOpenFile(): void;
  onNewWord(): void;
  onSave(): void;
  onSaveAs(): void;
  onExportText(): void;
  onExportPdf(): void;
  onPrint(): void;
  onError(message: string): void;
}

interface CapturedFormat {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  subscript: boolean;
  superscript: boolean;
  fontFamily: string | null;
  fontSize: string | null;
  color: string | null;
  highlightColor: string | null;
}

const EMPTY_STATS: WordDocStats = {
  chars: 0,
  nonSpaceChars: 0,
  cjkChars: 0,
  englishWords: 0,
  paragraphs: 0,
};

const FONT_FAMILIES = [
  { label: '默认字体', value: '' },
  { label: '微软雅黑', value: '微软雅黑' },
  { label: '宋体', value: '宋体' },
  { label: '黑体', value: '黑体' },
  { label: '楷体', value: '楷体' },
  { label: '仿宋', value: '仿宋' },
  { label: 'Consolas', value: 'Consolas' },
];

const LINE_HEIGHTS = [
  { label: '默认行距', value: '' },
  { label: '单倍 (1.0)', value: '1' },
  { label: '1.15 倍', value: '1.15' },
  { label: '1.5 倍', value: '1.5' },
  { label: '2.0 倍', value: '2' },
];

const CELL_SHADING_SWATCHES = [
  { label: '清除底纹', value: null, swatch: '#FFFFFF' },
  { label: '浅蓝表头', value: '#D9E1F2', swatch: '#D9E1F2' },
  { label: '浅灰底纹', value: '#F4F4F5', swatch: '#F4F4F5' },
  { label: '浅黄提示', value: '#FEF9C3', swatch: '#FEF9C3' },
  { label: '深蓝标题', value: '#1F4E79', swatch: '#1F4E79' },
];

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function guessImageMime(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/png';
}

function scrollEditorPosIntoView(editor: Editor, pos: number): void {
  try {
    const safePos = Math.max(0, Math.min(pos, editor.state.doc.content.size));
    const domInfo = editor.view.domAtPos(safePos);
    const node = domInfo.node;
    const el = node instanceof HTMLElement ? node : node.parentElement;
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  } catch {
    // 忽略极端选区越界
  }
}

interface SingleWordEditorProps {
  entry: WordDocumentEntry;
  active: boolean;
  painterArmed: boolean;
  onRegisterEditor(docId: string, editor: Editor | null): void;
  onDocUpdated(docId: string, editor: Editor): void;
  onHeaderFooterChange(docId: string, field: 'headerText' | 'footerText', value: string): void;
  onDocMetaChange(docId: string, stats: WordDocStats, outline: OutlineHeadingItem[]): void;
  onEditorMouseUp(editor: Editor): void;
}

function SingleWordEditor({
  entry,
  active,
  painterArmed,
  onRegisterEditor,
  onDocUpdated,
  onHeaderFooterChange,
  onDocMetaChange,
  onEditorMouseUp,
}: SingleWordEditorProps): React.JSX.Element {
  const [headerText, setHeaderText] = useState(entry.baseAst.headerText ?? '');
  const [footerText, setFooterText] = useState(entry.baseAst.footerText ?? '');
  const docUpdatedRef = useRef(onDocUpdated);
  const metaRef = useRef(onDocMetaChange);
  const metaTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  docUpdatedRef.current = onDocUpdated;
  metaRef.current = onDocMetaChange;

  const emitMeta = (ed: Editor): void => {
    const stats = computeWordStats(ed.getText(), countDocParagraphs(ed.state.doc));
    const outline = extractOutlineFromDoc(ed.state.doc);
    metaRef.current(entry.docId, stats, outline);
  };

  const scheduleMeta = (ed: Editor): void => {
    if (metaTimerRef.current !== null) clearTimeout(metaTimerRef.current);
    metaTimerRef.current = setTimeout(() => {
      metaTimerRef.current = null;
      if (!ed.isDestroyed) emitMeta(ed);
    }, 120);
  };

  useEffect(() => {
    return () => {
      if (metaTimerRef.current !== null) clearTimeout(metaTimerRef.current);
    };
  }, []);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ trailingNode: false }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      TextStyle,
      FontSize,
      ParagraphLayout,
      SubscriptMark,
      SuperscriptMark,
      Color,
      FontFamily,
      Highlight.configure({ multicolor: true }),
      Table.configure({ resizable: true }),
      TableRow,
      ShadedTableHeader,
      ShadedTableCell,
      Image.configure({ allowBase64: true }),
      CharacterCount,
      WordSearchHighlight,
    ],
    content: entry.initialHtml,
    editorProps: {
      attributes: {
        class: 'kaijuan-word-prose min-h-[920px]',
        spellcheck: 'false',
      },
    },
    onCreate: ({ editor: ed }) => {
      emitMeta(ed);
    },
    onUpdate: ({ editor: ed }) => {
      docUpdatedRef.current(entry.docId, ed);
      scheduleMeta(ed);
    },
  });

  useEffect(() => {
    onRegisterEditor(entry.docId, editor);
    return () => {
      onRegisterEditor(entry.docId, null);
    };
  }, [editor, entry.docId, onRegisterEditor]);

  return (
    <div
      data-testid={`word-doc-pane-${entry.docId}`}
      className={
        active
          ? `h-full overflow-auto bg-zinc-100 px-6 py-6 ${painterArmed ? 'cursor-crosshair' : ''}`
          : 'hidden'
      }
      onMouseUp={() => {
        if (editor) onEditorMouseUp(editor);
      }}
    >
      <div className="mx-auto w-full max-w-[820px] rounded border border-zinc-200 bg-white px-14 py-10 shadow-sm">
        {/* 可编辑页眉 */}
        <input
          type="text"
          data-testid="word-header-input"
          aria-label="页眉"
          value={headerText}
          placeholder="点击输入页眉（留空则不显示）"
          onChange={(e) => {
            const val = e.target.value;
            setHeaderText(val);
            onHeaderFooterChange(entry.docId, 'headerText', val);
          }}
          className="mb-5 w-full border-b border-dashed border-zinc-200 bg-transparent pb-1.5 text-right text-xs text-zinc-500 placeholder:text-zinc-300 focus:border-blue-400 focus:text-zinc-700 focus:outline-none"
        />

        <EditorContent editor={editor} />

        {/* 可编辑页脚 */}
        <input
          type="text"
          data-testid="word-footer-input"
          aria-label="页脚"
          value={footerText}
          placeholder="点击输入页脚（留空则不显示）"
          onChange={(e) => {
            const val = e.target.value;
            setFooterText(val);
            onHeaderFooterChange(entry.docId, 'footerText', val);
          }}
          className="mt-8 w-full border-t border-dashed border-zinc-200 bg-transparent pt-2 text-center text-xs text-zinc-500 placeholder:text-zinc-300 focus:border-blue-400 focus:text-zinc-700 focus:outline-none"
        />
      </div>
    </div>
  );
}

export const WordHost = forwardRef<WordHostHandle, WordHostProps>(function WordHost(
  {
    visible,
    activeTab,
    onReady,
    onDirtyChange,
    onOpenFile,
    onNewWord,
    onSave,
    onSaveAs,
    onExportText,
    onExportPdf,
    onPrint,
    onError,
  },
  ref,
) {
  const [entries, setEntries] = useState<WordDocumentEntry[]>([]);
  const [statsMap, setStatsMap] = useState<Record<string, WordDocStats>>({});
  const [outlineMap, setOutlineMap] = useState<Record<string, OutlineHeadingItem[]>>({});
  const [dismissedWarningFor, setDismissedWarningFor] = useState<string | null>(null);
  const [linkDialog, setLinkDialog] = useState<{ open: boolean; url: string }>({ open: false, url: '' });
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [painterFormat, setPainterFormat] = useState<CapturedFormat | null>(null);
  const [, setToolbarTick] = useState(0);

  const editorsMapRef = useRef<Map<string, Editor>>(new Map());
  const astMapRef = useRef<Map<string, KaijuanDocAst>>(new Map());
  const cleanBaselineRef = useRef<Map<string, { doc: PmNode; header: string; footer: string; savedOnce: boolean }>>(
    new Map(),
  );
  const findInputRef = useRef<HTMLInputElement>(null);
  const onReadyRef = useRef(onReady);
  const onDirtyChangeRef = useRef(onDirtyChange);
  onReadyRef.current = onReady;
  onDirtyChangeRef.current = onDirtyChange;

  useEffect(() => {
    onReadyRef.current();
  }, []);

  const syncDirtyFor = useRef((docId: string, editorOverride?: Editor) => {
    const ed = editorOverride ?? editorsMapRef.current.get(docId);
    const ast = astMapRef.current.get(docId);
    const base = cleanBaselineRef.current.get(docId);
    if (!ed || !ast || !base) return;
    // 文档尚未保存过且撤销栈深度为 0 时（含插件首次自动归一化如表尾补空段），同步干净基线避免误标脏
    if (!base.savedOnce && undoDepth(ed.state) === 0) {
      base.doc = ed.state.doc;
    }
    const header = (ast.headerText ?? '').trim();
    const footer = (ast.footerText ?? '').trim();
    const isClean = ed.state.doc.eq(base.doc) && header === base.header && footer === base.footer;
    onDirtyChangeRef.current(docId, !isClean);
  }).current;

  const handleRegisterEditor = useRef((docId: string, editor: Editor | null) => {
    if (editor) {
      editorsMapRef.current.set(docId, editor);
      const ast = astMapRef.current.get(docId);
      cleanBaselineRef.current.set(docId, {
        doc: editor.state.doc,
        header: (ast?.headerText ?? '').trim(),
        footer: (ast?.footerText ?? '').trim(),
        savedOnce: false,
      });
    } else {
      editorsMapRef.current.delete(docId);
      cleanBaselineRef.current.delete(docId);
    }
  }).current;

  const handleDocUpdated = useRef((docId: string, editor: Editor) => {
    syncDirtyFor(docId, editor);
  }).current;

  const handleDocMetaChange = useRef((docId: string, stats: WordDocStats, outline: OutlineHeadingItem[]) => {
    setStatsMap((prev) => ({ ...prev, [docId]: stats }));
    setOutlineMap((prev) => ({ ...prev, [docId]: outline }));
  }).current;

  const handleHeaderFooterChange = useRef((docId: string, field: 'headerText' | 'footerText', value: string) => {
    const cur = astMapRef.current.get(docId);
    if (!cur) return;
    const trimmed = value.trim();
    const next: KaijuanDocAst = { ...cur };
    if (trimmed === '') delete next[field];
    else next[field] = trimmed;
    astMapRef.current.set(docId, next);
    syncDirtyFor(docId);
  }).current;

  const openFindBar = useCallback((withReplace = false): void => {
    setFindOpen(true);
    if (withReplace) setReplaceOpen(true);
    setTimeout(() => {
      findInputRef.current?.focus();
      findInputRef.current?.select();
    }, 0);
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      openDocument(docId: string, html: string, ast: KaijuanDocAst): void {
        astMapRef.current.set(docId, ast);
        setEntries((prev) => {
          if (prev.some((e) => e.docId === docId)) return prev;
          return [...prev, { docId, initialHtml: html, baseAst: ast }];
        });
      },
      updateBaseAst(docId: string, ast: KaijuanDocAst): void {
        astMapRef.current.set(docId, ast);
        const ed = editorsMapRef.current.get(docId);
        if (ed) {
          cleanBaselineRef.current.set(docId, {
            doc: ed.state.doc,
            header: (ast.headerText ?? '').trim(),
            footer: (ast.footerText ?? '').trim(),
            savedOnce: true,
          });
        }
      },
      disposeDocument(docId: string): void {
        astMapRef.current.delete(docId);
        editorsMapRef.current.delete(docId);
        cleanBaselineRef.current.delete(docId);
        setEntries((prev) => prev.filter((e) => e.docId !== docId));
        setStatsMap((prev) => {
          const next = { ...prev };
          delete next[docId];
          return next;
        });
        setOutlineMap((prev) => {
          const next = { ...prev };
          delete next[docId];
          return next;
        });
      },
      snapshotDocument(docId: string): { html: string; ast: KaijuanDocAst } | undefined {
        const ed = editorsMapRef.current.get(docId);
        const ast = astMapRef.current.get(docId);
        if (!ed || !ast) return undefined;
        return { html: ed.getHTML(), ast };
      },
      openFind(withReplace = false): void {
        openFindBar(withReplace);
      },
    }),
    [openFindBar],
  );

  const activeEditor = activeTab ? editorsMapRef.current.get(activeTab.id) : undefined;
  const activeStats = activeTab ? (statsMap[activeTab.id] ?? EMPTY_STATS) : EMPTY_STATS;
  const activeOutline = activeTab ? (outlineMap[activeTab.id] ?? []) : [];

  useEffect(() => {
    if (!activeEditor) return;
    const bump = (): void => setToolbarTick((n) => n + 1);
    activeEditor.on('selectionUpdate', bump);
    activeEditor.on('transaction', bump);
    return () => {
      activeEditor.off('selectionUpdate', bump);
      activeEditor.off('transaction', bump);
    };
  }, [activeEditor]);

  // 同步查找词与大小写开关到当前活动编辑器
  useEffect(() => {
    if (!activeEditor) return;
    if (!findOpen) {
      const st = SEARCH_PLUGIN_KEY.getState(activeEditor.state);
      if (st && (st.query !== '' || st.matches.length > 0)) {
        activeEditor.commands.clearSearch();
      }
      return;
    }
    activeEditor.commands.setSearchQuery(findQuery, caseSensitive);
    const st = SEARCH_PLUGIN_KEY.getState(activeEditor.state);
    if (st && st.matches.length > 0) {
      scrollEditorPosIntoView(activeEditor, st.matches[st.activeIndex]!.from);
    }
  }, [activeEditor, findOpen, findQuery, caseSensitive]);

  const closeFindBar = useCallback((): void => {
    setFindOpen(false);
    setReplaceOpen(false);
    for (const ed of editorsMapRef.current.values()) {
      ed.commands.clearSearch();
    }
  }, []);

  // 按 Esc 取消格式刷或关闭查找栏
  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      if (painterFormat !== null) {
        setPainterFormat(null);
      } else if (findOpen) {
        closeFindBar();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visible, painterFormat, findOpen, closeFindBar]);

  const searchState = activeEditor ? SEARCH_PLUGIN_KEY.getState(activeEditor.state) : undefined;
  const matchCount = searchState?.matches.length ?? 0;
  const activeMatchIndex = searchState?.activeIndex ?? 0;

  const stepMatch = (delta: number): void => {
    if (!activeEditor || matchCount === 0) return;
    const nextIdx = (activeMatchIndex + delta + matchCount) % matchCount;
    activeEditor.commands.setSearchActiveIndex(nextIdx);
    const st = SEARCH_PLUGIN_KEY.getState(activeEditor.state);
    const m = st?.matches[st.activeIndex];
    if (m) scrollEditorPosIntoView(activeEditor, m.from);
  };

  const handleReplaceOne = (): void => {
    if (!activeEditor || !searchState || searchState.matches.length === 0) return;
    const target = searchState.matches[searchState.activeIndex];
    if (!target) return;
    const { tr } = activeEditor.state;
    tr.insertText(replaceText, target.from, target.to);
    activeEditor.view.dispatch(tr);
  };

  const handleReplaceAll = (): void => {
    if (!activeEditor || !searchState || searchState.matches.length === 0) return;
    // 在单次 ProseMirror 事务中自后向前替换全部匹配，保证单次 Ctrl+Z 完整撤销
    const { tr } = activeEditor.state;
    for (let i = searchState.matches.length - 1; i >= 0; i--) {
      const m = searchState.matches[i]!;
      tr.insertText(replaceText, m.from, m.to);
    }
    activeEditor.view.dispatch(tr);
  };

  const handleToggleFormatPainter = (): void => {
    if (painterFormat !== null) {
      setPainterFormat(null);
      return;
    }
    if (!activeEditor) return;
    const textStyleAttrs = activeEditor.getAttributes('textStyle');
    const highlightAttrs = activeEditor.getAttributes('highlight');
    setPainterFormat({
      bold: activeEditor.isActive('bold'),
      italic: activeEditor.isActive('italic'),
      underline: activeEditor.isActive('underline'),
      strike: activeEditor.isActive('strike'),
      subscript: activeEditor.isActive('subscript'),
      superscript: activeEditor.isActive('superscript'),
      fontFamily: (textStyleAttrs.fontFamily as string | undefined) ?? null,
      fontSize: (textStyleAttrs.fontSize as string | undefined) ?? null,
      color: (textStyleAttrs.color as string | undefined) ?? null,
      highlightColor: activeEditor.isActive('highlight')
        ? ((highlightAttrs.color as string | undefined) ?? '#FEF08A')
        : null,
    });
  };

  const handleEditorMouseUp = useCallback(
    (ed: Editor): void => {
      if (painterFormat === null) return;
      if (ed.state.selection.empty) return;
      let chain = ed.chain().focus();
      chain = painterFormat.bold ? chain.setBold() : chain.unsetBold();
      chain = painterFormat.italic ? chain.setItalic() : chain.unsetItalic();
      chain = painterFormat.underline ? chain.setUnderline() : chain.unsetUnderline();
      chain = painterFormat.strike ? chain.setStrike() : chain.unsetStrike();
      if (painterFormat.subscript) chain = chain.setMark('subscript');
      else chain = chain.unsetMark('subscript');
      if (painterFormat.superscript) chain = chain.setMark('superscript');
      else chain = chain.unsetMark('superscript');
      if (painterFormat.fontFamily) chain = chain.setFontFamily(painterFormat.fontFamily);
      else chain = chain.unsetFontFamily();
      if (painterFormat.fontSize) chain = chain.setFontSize(painterFormat.fontSize);
      else chain = chain.unsetFontSize();
      if (painterFormat.color) chain = chain.setColor(painterFormat.color);
      else chain = chain.unsetColor();
      if (painterFormat.highlightColor) chain = chain.setHighlight({ color: painterFormat.highlightColor });
      else chain = chain.unsetHighlight();
      chain.run();
      setPainterFormat(null);
    },
    [painterFormat],
  );

  const handleJumpToOutline = (item: OutlineHeadingItem): void => {
    if (!activeEditor) return;
    const targetPos = Math.min(item.pos + 1, activeEditor.state.doc.content.size);
    activeEditor.chain().focus().setTextSelection(targetPos).run();
    scrollEditorPosIntoView(activeEditor, targetPos);
  };

  const handleInsertImage = async (): Promise<void> => {
    if (!activeEditor) return;
    try {
      const picked = await window.kaijuan.dialog.openImage('选择要插入文档的图片');
      if (!picked) return;
      const bytes = await window.kaijuan.files.readImageBytes(picked);
      const mime = guessImageMime(picked);
      const dataUrl = `data:${mime};base64,${bytesToBase64(bytes)}`;
      activeEditor.chain().focus().setImage({ src: dataUrl }).run();
    } catch (err) {
      onError(`插入图片失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const openLinkDialog = (): void => {
    if (!activeEditor) return;
    const prevHref = (activeEditor.getAttributes('link').href as string | undefined) ?? 'https://';
    setLinkDialog({ open: true, url: prevHref });
  };

  const applyLink = (): void => {
    if (!activeEditor) return;
    const url = linkDialog.url.trim();
    if (url === '' || url === 'https://') {
      activeEditor.chain().focus().unsetLink().run();
    } else {
      activeEditor.chain().focus().extendMarkRange('link').setLink({ href: url }).run();
    }
    setLinkDialog({ open: false, url: '' });
  };

  const unsupported = activeTab?.unsupportedFeatures ?? [];
  const showUnsupportedBanner =
    visible && activeTab !== undefined && unsupported.length > 0 && dismissedWarningFor !== activeTab.id;

  const formatLabel = activeTab?.untitled
    ? '新建未保存'
    : activeTab?.wordFormat === 'md'
      ? 'Markdown'
      : activeTab?.wordFormat === 'txt'
        ? `TXT (${activeTab.textEncoding ?? 'utf-8'})`
        : 'DOCX';

  const currentHeadingValue = activeEditor?.isActive('heading', { level: 1 })
    ? 'h1'
    : activeEditor?.isActive('heading', { level: 2 })
      ? 'h2'
      : activeEditor?.isActive('heading', { level: 3 })
        ? 'h3'
        : 'p';

  const currentFontSize = (activeEditor?.getAttributes('textStyle').fontSize as string) ?? '';
  const currentBlockAttrs = activeEditor?.isActive('heading')
    ? activeEditor.getAttributes('heading')
    : activeEditor?.getAttributes('paragraph');
  const currentLineHeight = (currentBlockAttrs?.lineHeight as string) ?? '';
  const isIndented = Boolean(currentBlockAttrs?.textIndent);
  const inTable = Boolean(activeEditor?.isActive('table'));

  const btnCls = (active?: boolean): string =>
    `rounded px-2 py-1 text-xs transition-colors ${
      active ? 'bg-blue-100 font-semibold text-blue-800' : 'text-zinc-700 hover:bg-zinc-200/70'
    }`;

  return (
    <div
      data-testid="word-workspace"
      className={visible ? 'flex h-full w-full flex-col overflow-hidden bg-zinc-100' : 'hidden'}
    >
      {/* 顶栏 1：文件操作条 */}
      <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-zinc-200 bg-zinc-50 px-3 text-xs text-zinc-700 select-none">
        <button
          type="button"
          data-testid="word-btn-save"
          onClick={onSave}
          title="保存 (Ctrl+S)"
          className="rounded bg-blue-600 px-2.5 py-1 font-medium text-white hover:bg-blue-700"
        >
          保存
        </button>
        <button
          type="button"
          data-testid="word-btn-save-as"
          onClick={onSaveAs}
          title="另存为 (Ctrl+Shift+S)"
          className="rounded border border-zinc-300 bg-white px-2.5 py-1 text-zinc-700 hover:bg-zinc-100"
        >
          另存为
        </button>
        <button
          type="button"
          data-testid="word-btn-export-text"
          onClick={onExportText}
          title="导出为 Markdown (.md) 或纯文本 (.txt)"
          className="rounded border border-zinc-300 bg-white px-2.5 py-1 text-zinc-700 hover:bg-zinc-100"
        >
          导出 MD/TXT
        </button>
        <button
          type="button"
          data-testid="word-btn-export-pdf"
          onClick={onExportPdf}
          title="导出为可检索矢量 PDF"
          className="rounded border border-blue-300 bg-blue-50 px-2.5 py-1 font-medium text-blue-700 hover:bg-blue-100"
        >
          导出 PDF
        </button>
        <button
          type="button"
          data-testid="word-btn-print"
          onClick={onPrint}
          title="页面设置与打印 (Ctrl+P)"
          className="rounded border border-zinc-300 bg-white px-2.5 py-1 text-zinc-700 hover:bg-zinc-100"
        >
          打印
        </button>
        <span className="mx-1 h-4 w-px bg-zinc-300" aria-hidden="true" />
        <button
          type="button"
          onClick={onNewWord}
          title="新建空白文档"
          className="rounded px-2 py-1 text-zinc-700 hover:bg-zinc-200/70"
        >
          新建文档
        </button>
        <button
          type="button"
          onClick={onOpenFile}
          title="打开文件 (Ctrl+O)"
          className="rounded px-2 py-1 text-zinc-700 hover:bg-zinc-200/70"
        >
          打开文件
        </button>
        <span className="mx-1 h-4 w-px bg-zinc-300" aria-hidden="true" />
        <button
          type="button"
          disabled={!activeEditor?.can().undo()}
          onClick={() => activeEditor?.chain().focus().undo().run()}
          title="撤销 (Ctrl+Z)"
          className="rounded px-2 py-1 text-zinc-700 hover:bg-zinc-200/70 disabled:opacity-40"
        >
          撤销
        </button>
        <button
          type="button"
          disabled={!activeEditor?.can().redo()}
          onClick={() => activeEditor?.chain().focus().redo().run()}
          title="重做 (Ctrl+Y)"
          className="rounded px-2 py-1 text-zinc-700 hover:bg-zinc-200/70 disabled:opacity-40"
        >
          重做
        </button>
        <span className="mx-1 h-4 w-px bg-zinc-300" aria-hidden="true" />
        <button
          type="button"
          data-testid="word-btn-outline"
          onClick={() => setOutlineOpen((v) => !v)}
          title="切换左侧标题大纲导航"
          className={btnCls(outlineOpen)}
        >
          大纲 ({activeOutline.length})
        </button>
        <button
          type="button"
          data-testid="word-btn-find"
          onClick={() => openFindBar(false)}
          title="查找与替换 (Ctrl+F / Ctrl+H)"
          className={btnCls(findOpen)}
        >
          查找替换
        </button>
        <span className="ml-auto rounded bg-blue-50 px-2 py-0.5 font-mono text-[11px] font-medium text-blue-700">
          {formatLabel}
        </span>
      </div>

      {/* 顶栏 2：富文本排版工具条 */}
      <div className="flex flex-wrap items-center gap-1 border-b border-zinc-200 bg-white px-3 py-1.5 text-xs select-none">
        <button
          type="button"
          data-testid="word-btn-format-painter"
          onClick={handleToggleFormatPainter}
          title={
            painterFormat
              ? '格式刷已激活：拖选目标文字即可应用格式（按 Esc 取消）'
              : '格式刷：复制当前光标/选区格式，再拖选目标文字应用'
          }
          className={
            painterFormat
              ? 'rounded bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-800 ring-1 ring-amber-400'
              : btnCls(false)
          }
        >
          格式刷
        </button>
        <span className="mx-0.5 h-4 w-px bg-zinc-200" aria-hidden="true" />

        <select
          aria-label="段落层级"
          value={currentHeadingValue}
          onChange={(e) => {
            if (!activeEditor) return;
            const v = e.target.value;
            if (v === 'p') activeEditor.chain().focus().setParagraph().run();
            else if (v === 'h1') activeEditor.chain().focus().toggleHeading({ level: 1 }).run();
            else if (v === 'h2') activeEditor.chain().focus().toggleHeading({ level: 2 }).run();
            else if (v === 'h3') activeEditor.chain().focus().toggleHeading({ level: 3 }).run();
          }}
          className="rounded border border-zinc-300 bg-white px-1.5 py-1 text-xs text-zinc-800"
        >
          <option value="p">正文</option>
          <option value="h1">标题 1</option>
          <option value="h2">标题 2</option>
          <option value="h3">标题 3</option>
        </select>

        <select
          aria-label="字体"
          value={(activeEditor?.getAttributes('textStyle').fontFamily as string) ?? ''}
          onChange={(e) => {
            if (!activeEditor) return;
            const font = e.target.value;
            if (font === '') activeEditor.chain().focus().unsetFontFamily().run();
            else activeEditor.chain().focus().setFontFamily(font).run();
          }}
          className="rounded border border-zinc-300 bg-white px-1.5 py-1 text-xs text-zinc-800"
        >
          {FONT_FAMILIES.map((f) => (
            <option key={f.label} value={f.value}>
              {f.label}
            </option>
          ))}
        </select>

        <select
          aria-label="中文字号"
          data-testid="word-select-fontsize"
          value={currentFontSize}
          onChange={(e) => {
            if (!activeEditor) return;
            const sz = e.target.value;
            if (sz === '') activeEditor.chain().focus().unsetFontSize().run();
            else activeEditor.chain().focus().setFontSize(sz).run();
          }}
          className="rounded border border-zinc-300 bg-white px-1.5 py-1 text-xs text-zinc-800"
        >
          <option value="">字号</option>
          {CHINESE_FONT_SIZE_PT.map((s) => (
            <option key={s.label} value={`${s.pt}pt`}>
              {s.label} ({s.pt}pt)
            </option>
          ))}
        </select>

        <span className="mx-0.5 h-4 w-px bg-zinc-200" aria-hidden="true" />
        <button
          type="button"
          title="加粗 (Ctrl+B)"
          onClick={() => activeEditor?.chain().focus().toggleBold().run()}
          className={btnCls(activeEditor?.isActive('bold'))}
        >
          <strong>B</strong>
        </button>
        <button
          type="button"
          title="斜体 (Ctrl+I)"
          onClick={() => activeEditor?.chain().focus().toggleItalic().run()}
          className={btnCls(activeEditor?.isActive('italic'))}
        >
          <em>I</em>
        </button>
        <button
          type="button"
          title="下划线 (Ctrl+U)"
          onClick={() => activeEditor?.chain().focus().toggleUnderline().run()}
          className={btnCls(activeEditor?.isActive('underline'))}
        >
          <span className="underline">U</span>
        </button>
        <button
          type="button"
          title="删除线"
          onClick={() => activeEditor?.chain().focus().toggleStrike().run()}
          className={btnCls(activeEditor?.isActive('strike'))}
        >
          <span className="line-through">S</span>
        </button>
        <button
          type="button"
          data-testid="word-btn-sup"
          title="上标"
          onClick={() => activeEditor?.chain().focus().toggleSuperscript().run()}
          className={btnCls(activeEditor?.isActive('superscript'))}
        >
          X<sup>2</sup>
        </button>
        <button
          type="button"
          data-testid="word-btn-sub"
          title="下标"
          onClick={() => activeEditor?.chain().focus().toggleSubscript().run()}
          className={btnCls(activeEditor?.isActive('subscript'))}
        >
          X<sub>2</sub>
        </button>
        <button
          type="button"
          title="黄色荧光高亮"
          onClick={() => activeEditor?.chain().focus().toggleHighlight({ color: '#FEF08A' }).run()}
          className={btnCls(activeEditor?.isActive('highlight'))}
        >
          高亮
        </button>
        <label className="flex items-center gap-1 rounded px-1.5 py-0.5 text-zinc-600 hover:bg-zinc-100" title="文字颜色">
          <span>字色</span>
          <input
            type="color"
            value={(activeEditor?.getAttributes('textStyle').color as string) || '#18181b'}
            onChange={(e) => activeEditor?.chain().focus().setColor(e.target.value).run()}
            className="h-4 w-4 cursor-pointer border-0 bg-transparent p-0"
          />
        </label>

        <span className="mx-0.5 h-4 w-px bg-zinc-200" aria-hidden="true" />
        <button
          type="button"
          onClick={() => activeEditor?.chain().focus().setTextAlign('left').run()}
          className={btnCls(activeEditor?.isActive({ textAlign: 'left' }))}
        >
          左
        </button>
        <button
          type="button"
          onClick={() => activeEditor?.chain().focus().setTextAlign('center').run()}
          className={btnCls(activeEditor?.isActive({ textAlign: 'center' }))}
        >
          中
        </button>
        <button
          type="button"
          onClick={() => activeEditor?.chain().focus().setTextAlign('right').run()}
          className={btnCls(activeEditor?.isActive({ textAlign: 'right' }))}
        >
          右
        </button>
        <button
          type="button"
          onClick={() => activeEditor?.chain().focus().setTextAlign('justify').run()}
          className={btnCls(activeEditor?.isActive({ textAlign: 'justify' }))}
        >
          两端
        </button>

        <button
          type="button"
          data-testid="word-btn-indent"
          title="首行缩进 2 字符 (24pt)"
          onClick={() => activeEditor?.chain().focus().setTextIndent(isIndented ? null : '24pt').run()}
          className={btnCls(isIndented)}
        >
          首行缩进
        </button>

        <select
          aria-label="行距"
          data-testid="word-select-lineheight"
          value={currentLineHeight}
          onChange={(e) => {
            if (!activeEditor) return;
            const lh = e.target.value;
            activeEditor.chain().focus().setLineHeight(lh === '' ? null : lh).run();
          }}
          className="rounded border border-zinc-300 bg-white px-1.5 py-1 text-xs text-zinc-800"
        >
          {LINE_HEIGHTS.map((l) => (
            <option key={l.label} value={l.value}>
              {l.label}
            </option>
          ))}
        </select>

        <span className="mx-0.5 h-4 w-px bg-zinc-200" aria-hidden="true" />
        <button
          type="button"
          onClick={() => activeEditor?.chain().focus().toggleBulletList().run()}
          className={btnCls(activeEditor?.isActive('bulletList'))}
        >
          项目符号
        </button>
        <button
          type="button"
          onClick={() => activeEditor?.chain().focus().toggleOrderedList().run()}
          className={btnCls(activeEditor?.isActive('orderedList'))}
        >
          编号
        </button>

        <span className="mx-0.5 h-4 w-px bg-zinc-200" aria-hidden="true" />
        <button
          type="button"
          data-testid="word-btn-link"
          onClick={openLinkDialog}
          className={btnCls(activeEditor?.isActive('link'))}
        >
          超链接
        </button>
        <button
          type="button"
          onClick={() => activeEditor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}
          className={btnCls(false)}
        >
          表格
        </button>
        <button type="button" onClick={() => void handleInsertImage()} className={btnCls(false)}>
          图片
        </button>
      </div>

      {/* 查找与替换工具条（Ctrl+F / Ctrl+H） */}
      {findOpen && (
        <div
          data-testid="word-find-bar"
          className="flex shrink-0 flex-col gap-1.5 border-b border-blue-200 bg-blue-50/60 px-3 py-2 text-xs text-zinc-800"
        >
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={findInputRef}
              type="text"
              data-testid="word-find-input"
              aria-label="查找文字"
              value={findQuery}
              onChange={(e) => setFindQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  stepMatch(e.shiftKey ? -1 : 1);
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  closeFindBar();
                }
              }}
              placeholder="输入要查找的文字…"
              className="w-56 rounded border border-zinc-300 bg-white px-2 py-1 text-xs focus:border-blue-500 focus:outline-none"
            />
            <span data-testid="word-find-counter" className="min-w-12 font-mono text-zinc-600">
              {matchCount > 0 ? `${activeMatchIndex + 1} / ${matchCount}` : '0 / 0'}
            </span>
            <button
              type="button"
              data-testid="word-find-prev"
              disabled={matchCount === 0}
              onClick={() => stepMatch(-1)}
              className="rounded border border-zinc-300 bg-white px-2 py-0.5 hover:bg-zinc-100 disabled:opacity-40"
            >
              上一个
            </button>
            <button
              type="button"
              data-testid="word-find-next"
              disabled={matchCount === 0}
              onClick={() => stepMatch(1)}
              className="rounded border border-zinc-300 bg-white px-2 py-0.5 hover:bg-zinc-100 disabled:opacity-40"
            >
              下一个
            </button>
            <label className="flex items-center gap-1 text-zinc-700 select-none">
              <input
                type="checkbox"
                data-testid="word-find-case"
                checked={caseSensitive}
                onChange={(e) => setCaseSensitive(e.target.checked)}
              />
              <span>区分大小写</span>
            </label>
            <button
              type="button"
              data-testid="word-find-toggle-replace"
              onClick={() => setReplaceOpen((v) => !v)}
              className="rounded px-2 py-0.5 text-blue-700 hover:bg-blue-100"
            >
              {replaceOpen ? '收起替换' : '展开替换'}
            </button>
            <button
              type="button"
              data-testid="word-find-close"
              aria-label="关闭查找替换"
              onClick={closeFindBar}
              className="ml-auto rounded px-2 py-0.5 text-zinc-500 hover:bg-zinc-200"
            >
              ✕
            </button>
          </div>

          {replaceOpen && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                data-testid="word-replace-input"
                aria-label="替换为"
                value={replaceText}
                onChange={(e) => setReplaceText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleReplaceOne();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    closeFindBar();
                  }
                }}
                placeholder="替换为…"
                className="w-56 rounded border border-zinc-300 bg-white px-2 py-1 text-xs focus:border-blue-500 focus:outline-none"
              />
              <button
                type="button"
                data-testid="word-btn-replace-one"
                disabled={matchCount === 0}
                onClick={handleReplaceOne}
                className="rounded border border-zinc-300 bg-white px-2.5 py-0.5 hover:bg-zinc-100 disabled:opacity-40"
              >
                替换
              </button>
              <button
                type="button"
                data-testid="word-btn-replace-all"
                disabled={matchCount === 0}
                onClick={handleReplaceAll}
                className="rounded bg-blue-600 px-2.5 py-0.5 font-medium text-white hover:bg-blue-700 disabled:opacity-40"
              >
                全部替换
              </button>
            </div>
          )}
        </div>
      )}

      {/* 表格上下文操作条：光标在表格内时自动显示 */}
      {inTable && (
        <div
          data-testid="word-table-toolbar"
          className="flex flex-wrap items-center gap-1 border-b border-blue-200 bg-blue-50/70 px-3 py-1 text-xs text-blue-900 select-none"
        >
          <span className="mr-1 font-semibold">表格：</span>
          <button
            type="button"
            onClick={() => activeEditor?.chain().focus().addRowBefore().run()}
            className="rounded px-2 py-0.5 hover:bg-blue-100"
          >
            上方插行
          </button>
          <button
            type="button"
            onClick={() => activeEditor?.chain().focus().addRowAfter().run()}
            className="rounded px-2 py-0.5 hover:bg-blue-100"
          >
            下方插行
          </button>
          <button
            type="button"
            onClick={() => activeEditor?.chain().focus().deleteRow().run()}
            className="rounded px-2 py-0.5 hover:bg-blue-100"
          >
            删行
          </button>
          <span className="mx-0.5 h-3.5 w-px bg-blue-200" aria-hidden="true" />
          <button
            type="button"
            onClick={() => activeEditor?.chain().focus().addColumnBefore().run()}
            className="rounded px-2 py-0.5 hover:bg-blue-100"
          >
            左侧插列
          </button>
          <button
            type="button"
            onClick={() => activeEditor?.chain().focus().addColumnAfter().run()}
            className="rounded px-2 py-0.5 hover:bg-blue-100"
          >
            右侧插列
          </button>
          <button
            type="button"
            onClick={() => activeEditor?.chain().focus().deleteColumn().run()}
            className="rounded px-2 py-0.5 hover:bg-blue-100"
          >
            删列
          </button>
          <span className="mx-0.5 h-3.5 w-px bg-blue-200" aria-hidden="true" />
          <button
            type="button"
            disabled={!activeEditor?.can().mergeCells()}
            onClick={() => activeEditor?.chain().focus().mergeCells().run()}
            className="rounded px-2 py-0.5 hover:bg-blue-100 disabled:opacity-40"
          >
            合并单元格
          </button>
          <button
            type="button"
            disabled={!activeEditor?.can().splitCell()}
            onClick={() => activeEditor?.chain().focus().splitCell().run()}
            className="rounded px-2 py-0.5 hover:bg-blue-100 disabled:opacity-40"
          >
            拆分单元格
          </button>
          <span className="mx-0.5 h-3.5 w-px bg-blue-200" aria-hidden="true" />
          <span className="text-[11px]">底纹：</span>
          {CELL_SHADING_SWATCHES.map((sw) => (
            <button
              key={sw.label}
              type="button"
              title={sw.label}
              onClick={() => activeEditor?.chain().focus().setCellAttribute('backgroundColor', sw.value).run()}
              className="h-4 w-4 rounded border border-zinc-400"
              style={{ backgroundColor: sw.swatch }}
            />
          ))}
          <button
            type="button"
            onClick={() => activeEditor?.chain().focus().deleteTable().run()}
            className="ml-auto rounded px-2 py-0.5 text-red-700 hover:bg-red-100"
          >
            删除表格
          </button>
        </div>
      )}

      {/* 未支持 OOXML 对象防误删提醒条 */}
      {showUnsupportedBanner && (
        <div
          data-testid="word-unsupported-banner"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-900"
        >
          <span>
            提示：此文档包含当前暂不支持编辑的原生对象（<strong>{unsupported.join('、')}</strong>
            ），覆盖保存前将提醒确认，建议另存为副本以保留原件。
          </span>
          <button
            type="button"
            onClick={() => setDismissedWarningFor(activeTab.id)}
            className="shrink-0 rounded px-2 py-0.5 text-amber-700 hover:bg-amber-100"
          >
            知道了
          </button>
        </div>
      )}

      {/* 主编辑区：可选左侧大纲栏 + A4 纸张编辑容器 */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {outlineOpen && (
          <aside
            data-testid="word-outline-panel"
            className="flex w-56 shrink-0 flex-col border-r border-zinc-200 bg-white"
          >
            <div className="flex items-center justify-between border-b border-zinc-100 px-3 py-2 text-xs font-semibold text-zinc-700">
              <span>文档大纲</span>
              <button
                type="button"
                onClick={() => setOutlineOpen(false)}
                className="rounded px-1.5 py-0.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
              >
                ✕
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-auto p-2 text-xs">
              {activeOutline.length === 0 ? (
                <p className="px-2 py-4 text-center text-[11px] text-zinc-400">
                  暂无标题，可在工具栏选择「标题 1/2/3」生成大纲
                </p>
              ) : (
                <ul className="space-y-0.5">
                  {activeOutline.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        data-testid="word-outline-item"
                        onClick={() => handleJumpToOutline(item)}
                        style={{ paddingLeft: `${8 + (item.level - 1) * 12}px` }}
                        className="w-full truncate rounded py-1.5 pr-2 text-left text-zinc-700 hover:bg-blue-50 hover:text-blue-700"
                        title={item.text}
                      >
                        <span className="mr-1 font-mono text-[10px] text-zinc-400">H{item.level}</span>
                        {item.text}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </aside>
        )}

        <div className="min-h-0 flex-1 overflow-hidden">
          {entries.map((entry) => (
            <SingleWordEditor
              key={entry.docId}
              entry={entry}
              active={activeTab?.id === entry.docId}
              painterArmed={painterFormat !== null}
              onRegisterEditor={handleRegisterEditor}
              onDocUpdated={handleDocUpdated}
              onHeaderFooterChange={handleHeaderFooterChange}
              onDocMetaChange={handleDocMetaChange}
              onEditorMouseUp={handleEditorMouseUp}
            />
          ))}
        </div>
      </div>

      {/* 底部状态栏 */}
      <footer className="flex h-7 shrink-0 items-center justify-between border-t border-zinc-200 bg-zinc-50 px-4 text-xs text-zinc-500 select-none">
        <span data-testid="word-status-chars">
          共 {activeStats.chars} 字符 · {activeStats.cjkChars} 中文字 · {activeStats.paragraphs} 段落
        </span>
        <span>
          {activeStats.englishWords > 0 ? `${activeStats.englishWords} 英文词 · ` : ''}
          纸张 A4 · {formatLabel}
        </span>
      </footer>

      {/* 插入/编辑超链接弹窗 */}
      {linkDialog.open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
          onClick={() => setLinkDialog({ open: false, url: '' })}
        >
          <div
            data-testid="dialog-word-link"
            className="w-full max-w-sm space-y-3 rounded-xl bg-white p-5 text-sm text-zinc-800 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-semibold text-zinc-900">设置超链接</h3>
            <input
              type="url"
              data-testid="input-word-link-url"
              value={linkDialog.url}
              onChange={(e) => setLinkDialog((prev) => ({ ...prev, url: e.target.value }))}
              placeholder="https://example.com"
              className="w-full rounded border border-zinc-300 px-2.5 py-1.5 text-xs text-zinc-800"
              onKeyDown={(e) => {
                if (e.key === 'Enter') applyLink();
              }}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  activeEditor?.chain().focus().unsetLink().run();
                  setLinkDialog({ open: false, url: '' });
                }}
                className="mr-auto rounded px-2.5 py-1 text-xs text-red-600 hover:bg-red-50"
              >
                移除链接
              </button>
              <button
                type="button"
                onClick={() => setLinkDialog({ open: false, url: '' })}
                className="rounded border border-zinc-300 px-3 py-1 text-xs text-zinc-700 hover:bg-zinc-100"
              >
                取消
              </button>
              <button
                type="button"
                data-testid="btn-confirm-word-link"
                onClick={applyLink}
                className="rounded bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700"
              >
                确定
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

export default WordHost;
