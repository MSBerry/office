/**
 * W2 自定义 Tiptap 3.35.3 扩展（零新增外部包）：
 * - FontSize：中文字号 pt 属性（挂在 textStyle 上，支持 <span style="font-size: 12pt">）；
 * - ParagraphLayout：行距（line-height）与首行缩进（text-indent）；
 * - SubscriptMark / SuperscriptMark：下标 <sub> 与上标 <sup>；
 * - ShadedTableCell / ShadedTableHeader：保留并可编辑单元格底纹 background-color。
 */
import { Extension, Mark, mergeAttributes } from '@tiptap/core';
import { TableCell, TableHeader } from '@tiptap/extension-table';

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
