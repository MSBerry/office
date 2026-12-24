/**
 * 第三期文字文档（Word / .docx / .md / .txt）共享类型与纯函数（主进程、任务进程、渲染进程共用）。
 */

export type WordSourceFormat = 'docx' | 'md' | 'txt';
export type WordTextEncoding = 'utf-8-bom' | 'utf-8' | 'gb18030';
export type WordPaperSize = 'A4' | 'A3' | 'Letter';
export type WordPrintOrientation = 'portrait' | 'landscape';

export interface WordPrintOptions {
  paperSize: WordPaperSize;
  orientation: WordPrintOrientation;
  marginTopMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  marginRightMm: number;
  showHeader: boolean;
  showFooter: boolean;
  showPageNumbers: boolean;
  headerText?: string;
  footerText?: string;
}

export const DEFAULT_WORD_PRINT_OPTIONS: WordPrintOptions = {
  paperSize: 'A4',
  orientation: 'portrait',
  marginTopMm: 25.4,
  marginBottomMm: 25.4,
  marginLeftMm: 31.8,
  marginRightMm: 31.8,
  showHeader: true,
  showFooter: true,
  showPageNumbers: true,
};

export interface WordScanResult {
  kind: 'ok' | 'encrypted' | 'corrupt';
  /** 检出的暂未完整编辑支持的原生 OOXML 对象（用于打开提示与覆盖前防误删保护）。 */
  features: string[];
}

export const CHINESE_FONT_SIZE_PT: ReadonlyArray<{ label: string; pt: number }> = [
  { label: '初号', pt: 42 },
  { label: '小初', pt: 36 },
  { label: '一号', pt: 26 },
  { label: '小一', pt: 24 },
  { label: '二号', pt: 22 },
  { label: '小二', pt: 18 },
  { label: '三号', pt: 16 },
  { label: '小三', pt: 15 },
  { label: '四号', pt: 14 },
  { label: '小四', pt: 12 },
  { label: '五号', pt: 10.5 },
  { label: '小五', pt: 9 },
  { label: '六号', pt: 7.5 },
  { label: '小六', pt: 6.5 },
  { label: '七号', pt: 5.5 },
  { label: '八号', pt: 5 },
];

export type DocAlign = 'left' | 'center' | 'right' | 'justify';

export interface DocTextRun {
  kind: 'text';
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  sub?: boolean;
  sup?: boolean;
  colorHex?: string;
  highlight?: string;
  fontFamily?: string;
  fontSizePt?: number;
  linkUrl?: string;
}

export interface DocImageRun {
  kind: 'image';
  dataBase64: string;
  mimeType: 'image/png' | 'image/jpeg';
  widthPx: number;
  heightPx: number;
}

export type DocInline = DocTextRun | DocImageRun;

export interface DocParagraphBlock {
  kind: 'paragraph';
  headingLevel?: 1 | 2 | 3 | 4 | 5 | 6;
  align?: DocAlign;
  firstLineIndentPt?: number;
  lineSpacing?: number;
  spaceAfterPt?: number;
  list?: { kind: 'bullet' | 'ordered'; level: number };
  inlines: DocInline[];
}

export interface DocTableCell {
  colspan?: number;
  rowspan?: number;
  fillHex?: string;
  isHeader?: boolean;
  paragraphs: DocParagraphBlock[];
}

export interface DocTableBlock {
  kind: 'table';
  rows: DocTableCell[][];
}

export type DocBlock = DocParagraphBlock | DocTableBlock;

export interface DocPageSettings {
  widthMm: number;
  heightMm: number;
  marginTopMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  marginRightMm: number;
}

export interface KaijuanDocAst {
  page: DocPageSettings;
  headerText?: string;
  footerText?: string;
  blocks: DocBlock[];
}

export function createBlankWordAst(): KaijuanDocAst {
  return {
    page: {
      widthMm: 210,
      heightMm: 297,
      marginTopMm: 25.4,
      marginBottomMm: 25.4,
      marginLeftMm: 31.8,
      marginRightMm: 31.8,
    },
    blocks: [{ kind: 'paragraph', inlines: [] }],
  };
}
