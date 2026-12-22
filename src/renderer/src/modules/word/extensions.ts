/**
 * W2 自定义 Tiptap 3.35.3 扩展（零新增外部包）：
 * - FontSize：中文字号 pt 属性（挂在 textStyle 上，支持 <span style="font-size: 12pt">）；
 * - ParagraphLayout：行距（line-height）与首行缩进（text-indent）；
 * - SubscriptMark / SuperscriptMark：下标 <sub> 与上标 <sup>；
 * - ShadedTableCell / ShadedTableHeader：保留并可编辑单元格底纹 background-color。
 */
import { Extension, Mark, mergeAttributes } from '@tiptap/core';
import { TableCell, TableHeader } from '@tiptap/extension-table';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { findMatchesInDoc, type TextMatchRange } from './doc-tools.ts';

export interface SearchPluginState {
  query: string;
  caseSensitive: boolean;
  matches: TextMatchRange[];
  activeIndex: number;
}

export const SEARCH_PLUGIN_KEY = new PluginKey<SearchPluginState>('kaijuanWordSearch');

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    fontSize: {
      setFontSize: (sizePt: string) => ReturnType;
      unsetFontSize: () => ReturnType;
    };
    paragraphLayout: {
      setLineHeight: (lineHeight: string | null) => ReturnType;
      setTextIndent: (indentPt: string | null) => ReturnType;
    };
    subscriptMark: {
      toggleSubscript: () => ReturnType;
    };
    superscriptMark: {
      toggleSuperscript: () => ReturnType;
    };
    wordSearch: {
      setSearchQuery: (query: string, caseSensitive: boolean) => ReturnType;
      setSearchActiveIndex: (index: number) => ReturnType;
      clearSearch: () => ReturnType;
    };
  }
}

export const FontSize = Extension.create({
  name: 'fontSize',
  addOptions() {
    return { types: ['textStyle'] };
  },
  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          fontSize: {
            default: null,
            parseHTML: (element: HTMLElement) => element.style.fontSize || null,
            renderHTML: (attributes: Record<string, unknown>) => {
              if (!attributes.fontSize) return {};
              return { style: `font-size: ${String(attributes.fontSize)}` };
            },
          },
        },
      },
    ];
  },
  addCommands() {
    return {
      setFontSize:
        (sizePt: string) =>
        ({ chain }) =>
          chain().setMark('textStyle', { fontSize: sizePt }).run(),
      unsetFontSize:
        () =>
        ({ chain }) =>
          chain().setMark('textStyle', { fontSize: null }).removeEmptyTextStyle().run(),
    };
  },
});

export const ParagraphLayout = Extension.create({
  name: 'paragraphLayout',
  addOptions() {
    return { types: ['paragraph', 'heading'] };
  },
  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          lineHeight: {
            default: null,
            parseHTML: (element: HTMLElement) => element.style.lineHeight || null,
            renderHTML: (attributes: Record<string, unknown>) => {
              if (!attributes.lineHeight) return {};
              return { style: `line-height: ${String(attributes.lineHeight)}` };
            },
          },
          textIndent: {
            default: null,
            parseHTML: (element: HTMLElement) => element.style.textIndent || null,
            renderHTML: (attributes: Record<string, unknown>) => {
              if (!attributes.textIndent) return {};
              return { style: `text-indent: ${String(attributes.textIndent)}` };
            },
          },
        },
      },
    ];
  },
  addCommands() {
    return {
      setLineHeight:
        (lineHeight: string | null) =>
        ({ commands }) => {
          const okP = commands.updateAttributes('paragraph', { lineHeight });
          const okH = commands.updateAttributes('heading', { lineHeight });
          return okP || okH;
        },
      setTextIndent:
        (indentPt: string | null) =>
        ({ commands }) => {
          const okP = commands.updateAttributes('paragraph', { textIndent: indentPt });
          const okH = commands.updateAttributes('heading', { textIndent: indentPt });
          return okP || okH;
        },
    };
  },
});

export const SubscriptMark = Mark.create({
  name: 'subscript',
  excludes: 'superscript',
  parseHTML() {
    return [{ tag: 'sub' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['sub', mergeAttributes(HTMLAttributes), 0];
  },
  addCommands() {
    return {
      toggleSubscript:
        () =>
        ({ commands }) =>
          commands.toggleMark(this.name),
    };
  },
});

export const SuperscriptMark = Mark.create({
  name: 'superscript',
  excludes: 'subscript',
  parseHTML() {
    return [{ tag: 'sup' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['sup', mergeAttributes(HTMLAttributes), 0];
  },
  addCommands() {
    return {
      toggleSuperscript:
        () =>
        ({ commands }) =>
          commands.toggleMark(this.name),
    };
  },
});

export const ShadedTableCell = TableCell.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      backgroundColor: {
        default: null,
        parseHTML: (element: HTMLElement) => element.style.backgroundColor || null,
        renderHTML: (attributes: Record<string, unknown>) => {
          if (!attributes.backgroundColor) return {};
          return { style: `background-color: ${String(attributes.backgroundColor)}` };
        },
      },
    };
  },
});

export const ShadedTableHeader = TableHeader.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      backgroundColor: {
        default: null,
        parseHTML: (element: HTMLElement) => element.style.backgroundColor || null,
        renderHTML: (attributes: Record<string, unknown>) => {
          if (!attributes.backgroundColor) return {};
          return { style: `background-color: ${String(attributes.backgroundColor)}` };
        },
      },
    };
  },
});

export const WordSearchHighlight = Extension.create({
  name: 'wordSearch',
  addCommands() {
    return {
      setSearchQuery:
        (query: string, caseSensitive: boolean) =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            dispatch(tr.setMeta(SEARCH_PLUGIN_KEY, { type: 'query', query, caseSensitive }));
          }
          return true;
        },
      setSearchActiveIndex:
        (index: number) =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            dispatch(tr.setMeta(SEARCH_PLUGIN_KEY, { type: 'index', index }));
          }
          return true;
        },
      clearSearch:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            dispatch(tr.setMeta(SEARCH_PLUGIN_KEY, { type: 'clear' }));
          }
          return true;
        },
    };
  },
  addProseMirrorPlugins() {
    return [
      new Plugin<SearchPluginState>({
        key: SEARCH_PLUGIN_KEY,
        state: {
          init: (): SearchPluginState => ({ query: '', caseSensitive: false, matches: [], activeIndex: 0 }),
          apply(tr, prev, _oldState, newState): SearchPluginState {
            const meta = tr.getMeta(SEARCH_PLUGIN_KEY) as
              | { type: 'query'; query: string; caseSensitive: boolean }
              | { type: 'index'; index: number }
              | { type: 'clear' }
              | undefined;
            if (meta?.type === 'clear') {
              return { query: '', caseSensitive: false, matches: [], activeIndex: 0 };
            }
            if (meta?.type === 'query') {
              const matches = findMatchesInDoc(newState.doc, meta.query, meta.caseSensitive);
              return {
                query: meta.query,
                caseSensitive: meta.caseSensitive,
                matches,
                activeIndex: matches.length > 0 ? 0 : 0,
              };
            }
            if (meta?.type === 'index') {
              const count = prev.matches.length;
              const nextIdx = count > 0 ? ((meta.index % count) + count) % count : 0;
              return { ...prev, activeIndex: nextIdx };
            }
            if (tr.docChanged && prev.query !== '') {
              const matches = findMatchesInDoc(newState.doc, prev.query, prev.caseSensitive);
              const nextIdx = matches.length > 0 ? Math.min(prev.activeIndex, matches.length - 1) : 0;
              return { ...prev, matches, activeIndex: nextIdx };
            }
            return prev;
          },
        },
        props: {
          decorations(state) {
            const st = SEARCH_PLUGIN_KEY.getState(state);
            if (!st || st.matches.length === 0) return DecorationSet.empty;
            const decos = st.matches.map((m, i) =>
              Decoration.inline(m.from, m.to, {
                class: i === st.activeIndex ? 'kaijuan-find-active' : 'kaijuan-find-match',
              }),
            );
            return DecorationSet.create(state.doc, decos);
          },
        },
      }),
    ];
  },
});
