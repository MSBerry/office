/**
 * 第三期文字文档宿主（W1 生产骨架）：
 * - 基于 W0 实测胜出的 Tiptap + ProseMirror 3.35.3（MIT），按需懒加载，不拖慢纯 PDF / 表格会话；
 * - 每个打开的文字标签持有独立编辑器实例（切标签隐藏不销毁，0ms 切换且各自保留独立撤销历史）；
 * - 初始内容于 useEditor 创建时直接注入，避免 Ctrl+Z 误撤销刚打开的原文；
 * - 开启 Image.configure({ allowBase64: true }) 以原生呈现 .docx 内嵌图片。
 */
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import TextAlign from '@tiptap/extension-text-align';
import { Color, FontFamily, TextStyle } from '@tiptap/extension-text-style';
import Highlight from '@tiptap/extension-highlight';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import Image from '@tiptap/extension-image';
import { CharacterCount } from '@tiptap/extensions';
import type { KaijuanDocAst } from '@shared/word.ts';
import type { TabItem } from '@renderer/shell/tabs.ts';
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
}

interface WordHostProps {
  visible: boolean;
  activeTab: TabItem | undefined;
  onReady(): void;
  onEdited(docId: string): void;
  onOpenFile(): void;
  onNewWord(): void;
  onSave(): void;
  onSaveAs(): void;
  onError(message: string): void;
}

const FONT_FAMILIES = [
  { label: '默认字体', value: '' },
  { label: '微软雅黑', value: '微软雅黑' },
  { label: '宋体', value: '宋体' },
  { label: '黑体', value: '黑体' },
  { label: '楷体', value: '楷体' },
  { label: '仿宋', value: '仿宋' },
  { label: 'Consolas', value: 'Consolas' },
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

interface SingleWordEditorProps {
  entry: WordDocumentEntry;
  active: boolean;
  onRegisterEditor(docId: string, editor: Editor | null): void;
  onEdited(docId: string): void;
  onStatsChange(docId: string, chars: number): void;
}

function SingleWordEditor({
  entry,
  active,
  onRegisterEditor,
  onEdited,
  onStatsChange,
}: SingleWordEditorProps): React.JSX.Element {
  const editedRef = useRef(onEdited);
  const statsRef = useRef(onStatsChange);
  editedRef.current = onEdited;
  statsRef.current = onStatsChange;

  const editor = useEditor({
    extensions: [
      StarterKit,
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      TextStyle,
      Color,
      FontFamily,
      Highlight.configure({ multicolor: true }),
      Table.configure({ resizable: true }),
      TableRow,
      TableHeader,
      TableCell,
      Image.configure({ allowBase64: true }),
      CharacterCount,
    ],
    content: entry.initialHtml,
    editorProps: {
      attributes: {
        class: 'kaijuan-word-prose min-h-[960px]',
        spellcheck: 'false',
      },
    },
    onCreate: ({ editor: ed }) => {
      statsRef.current(entry.docId, ed.storage.characterCount.characters());
    },
    onUpdate: ({ editor: ed }) => {
      editedRef.current(entry.docId);
      statsRef.current(entry.docId, ed.storage.characterCount.characters());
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
      className={active ? 'h-full overflow-auto bg-zinc-100 px-6 py-6' : 'hidden'}
    >
      <div className="mx-auto w-full max-w-[820px] rounded border border-zinc-200 bg-white px-14 py-12 shadow-sm">
        {entry.baseAst.headerText && (
          <div className="mb-4 border-b border-zinc-200 pb-1.5 text-right text-xs text-zinc-400 select-none">
            {entry.baseAst.headerText}
          </div>
        )}
        <EditorContent editor={editor} />
        {entry.baseAst.footerText && (
          <div className="mt-8 border-t border-zinc-200 pt-2 text-center text-xs text-zinc-400 select-none">
            {entry.baseAst.footerText}
          </div>
        )}
      </div>
    </div>
  );
}

export const WordHost = forwardRef<WordHostHandle, WordHostProps>(function WordHost(
  { visible, activeTab, onReady, onEdited, onOpenFile, onNewWord, onSave, onSaveAs, onError },
  ref,
) {
  const [entries, setEntries] = useState<WordDocumentEntry[]>([]);
  const [charCounts, setCharCounts] = useState<Record<string, number>>({});
  const [dismissedWarningFor, setDismissedWarningFor] = useState<string | null>(null);
  const [, setToolbarTick] = useState(0);

  const editorsMapRef = useRef<Map<string, Editor>>(new Map());
  const astMapRef = useRef<Map<string, KaijuanDocAst>>(new Map());
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  useEffect(() => {
    onReadyRef.current();
  }, []);

  const handleRegisterEditor = useRef((docId: string, editor: Editor | null) => {
    if (editor) editorsMapRef.current.set(docId, editor);
    else editorsMapRef.current.delete(docId);
  }).current;

  const handleStatsChange = useRef((docId: string, chars: number) => {
    setCharCounts((prev) => (prev[docId] === chars ? prev : { ...prev, [docId]: chars }));
  }).current;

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
      },
      disposeDocument(docId: string): void {
        astMapRef.current.delete(docId);
        editorsMapRef.current.delete(docId);
        setEntries((prev) => prev.filter((e) => e.docId !== docId));
        setCharCounts((prev) => {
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
    }),
    [],
  );

  const activeEditor = activeTab ? editorsMapRef.current.get(activeTab.id) : undefined;
  const activeChars = activeTab ? (charCounts[activeTab.id] ?? 0) : 0;

  // 选区或格式变动时刷新工具栏高亮状态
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
        <span className="ml-auto rounded bg-blue-50 px-2 py-0.5 font-mono text-[11px] font-medium text-blue-700">
          {formatLabel}
        </span>
      </div>

      {/* 顶栏 2：富文本排版工具条 */}
      <div className="flex flex-wrap items-center gap-1 border-b border-zinc-200 bg-white px-3 py-1.5 text-xs select-none">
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
          className="rounded border border-zinc-300 bg-white px-2 py-1 text-xs text-zinc-800"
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
          className="rounded border border-zinc-300 bg-white px-2 py-1 text-xs text-zinc-800"
        >
          {FONT_FAMILIES.map((f) => (
            <option key={f.label} value={f.value}>
              {f.label}
            </option>
          ))}
        </select>

        <span className="mx-1 h-4 w-px bg-zinc-200" aria-hidden="true" />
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
            className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
          />
        </label>

        <span className="mx-1 h-4 w-px bg-zinc-200" aria-hidden="true" />
        <button
          type="button"
          onClick={() => activeEditor?.chain().focus().setTextAlign('left').run()}
          className={btnCls(activeEditor?.isActive({ textAlign: 'left' }))}
        >
          左对齐
        </button>
        <button
          type="button"
          onClick={() => activeEditor?.chain().focus().setTextAlign('center').run()}
          className={btnCls(activeEditor?.isActive({ textAlign: 'center' }))}
        >
          居中
        </button>
        <button
          type="button"
          onClick={() => activeEditor?.chain().focus().setTextAlign('right').run()}
          className={btnCls(activeEditor?.isActive({ textAlign: 'right' }))}
        >
          右对齐
        </button>
        <button
          type="button"
          onClick={() => activeEditor?.chain().focus().setTextAlign('justify').run()}
          className={btnCls(activeEditor?.isActive({ textAlign: 'justify' }))}
        >
          两端
        </button>

        <span className="mx-1 h-4 w-px bg-zinc-200" aria-hidden="true" />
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
          编号列表
        </button>

        <span className="mx-1 h-4 w-px bg-zinc-200" aria-hidden="true" />
        <button
          type="button"
          onClick={() => activeEditor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}
          className={btnCls(false)}
        >
          插入表格
        </button>
        <button type="button" onClick={() => void handleInsertImage()} className={btnCls(false)}>
          插入图片
        </button>
      </div>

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

      {/* A4 纸张编辑容器（每个打开的文字标签独立实例，切标签零销毁） */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {entries.map((entry) => (
          <SingleWordEditor
            key={entry.docId}
            entry={entry}
            active={activeTab?.id === entry.docId}
            onRegisterEditor={handleRegisterEditor}
            onEdited={onEdited}
            onStatsChange={handleStatsChange}
          />
        ))}
      </div>

      {/* 底部状态栏 */}
      <footer className="flex h-7 shrink-0 items-center justify-between border-t border-zinc-200 bg-zinc-50 px-4 text-xs text-zinc-500 select-none">
        <span data-testid="word-status-chars">共 {activeChars} 字符</span>
        <span>纸张 A4 · {formatLabel}</span>
      </footer>
    </div>
  );
});

export default WordHost;
