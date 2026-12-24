/**
 * 第三期文字文档打印与导出矢量 PDF 排版引擎（W4，纯函数，无 Electron 依赖）：
 * - 支持纸张（A4 / A3 / Letter）、横纵向、四边页边距（mm）、页眉/页脚与动态页码（CSS Paged Media）；
 * - 完整还原中文宋体/微软雅黑排版、多级标题、首行缩进、行距、列表、上下标、合并底纹表格与内嵌图片；
 * - 内置 HTML 净化防御（移除 script 与事件处理器），供隐藏沙箱窗口安全调用 print() / printToPDF()。
 */
import {
  DEFAULT_WORD_PRINT_OPTIONS,
  type KaijuanDocAst,
  type WordPaperSize,
  type WordPrintOptions,
} from '../shared/word.ts';

export interface WordPrintHtmlResult {
  html: string;
  paperSize: WordPaperSize;
  landscape: boolean;
  headerText: string;
  footerText: string;
  showPageNumbers: boolean;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeCssString(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, ' ');
}

function clampMarginMm(val: number | undefined, fallback: number): number {
  const n = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
  return Math.round(Math.max(5, Math.min(60, n)) * 10) / 10;
}

/** 对富文本 HTML 做防御性净化：移除潜在脚本、iframe 与事件属性，保留排版标签与 data:image。 */
export function sanitizeWordBodyHtml(rawHtml: string): string {
  return rawHtml
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(['"])\s*javascript:[^'"]*\2/gi, '$1=$2#$2');
}

export function resolveWordPrintOptions(
  ast: KaijuanDocAst,
  rawOptions: Partial<WordPrintOptions> = {},
): WordPrintOptions {
  const page = ast.page;
  return {
    paperSize: rawOptions.paperSize ?? DEFAULT_WORD_PRINT_OPTIONS.paperSize,
    orientation: rawOptions.orientation ?? DEFAULT_WORD_PRINT_OPTIONS.orientation,
    marginTopMm: clampMarginMm(rawOptions.marginTopMm ?? page?.marginTopMm, DEFAULT_WORD_PRINT_OPTIONS.marginTopMm),
    marginBottomMm: clampMarginMm(
      rawOptions.marginBottomMm ?? page?.marginBottomMm,
      DEFAULT_WORD_PRINT_OPTIONS.marginBottomMm,
    ),
    marginLeftMm: clampMarginMm(
      rawOptions.marginLeftMm ?? page?.marginLeftMm,
      DEFAULT_WORD_PRINT_OPTIONS.marginLeftMm,
    ),
    marginRightMm: clampMarginMm(
      rawOptions.marginRightMm ?? page?.marginRightMm,
      DEFAULT_WORD_PRINT_OPTIONS.marginRightMm,
    ),
    showHeader: rawOptions.showHeader ?? DEFAULT_WORD_PRINT_OPTIONS.showHeader,
    showFooter: rawOptions.showFooter ?? DEFAULT_WORD_PRINT_OPTIONS.showFooter,
    showPageNumbers: rawOptions.showPageNumbers ?? DEFAULT_WORD_PRINT_OPTIONS.showPageNumbers,
    headerText: rawOptions.headerText !== undefined ? rawOptions.headerText : ast.headerText,
    footerText: rawOptions.footerText !== undefined ? rawOptions.footerText : ast.footerText,
  };
}

export function buildWordPrintHtml(
  bodyHtml: string,
  ast: KaijuanDocAst,
  rawOptions: Partial<WordPrintOptions> = {},
  title = '文档',
): WordPrintHtmlResult {
  const opts = resolveWordPrintOptions(ast, rawOptions);
  const paperCss = opts.paperSize === 'Letter' ? 'letter' : opts.paperSize;
  const orientationCss = opts.orientation === 'landscape' ? 'landscape' : 'portrait';
  const headerText = opts.showHeader ? (opts.headerText ?? '').trim() : '';
  const footerText = opts.showFooter ? (opts.footerText ?? '').trim() : '';

  const pageMarginBoxes: string[] = [];
  if (headerText !== '') {
    pageMarginBoxes.push(`
    @top-right {
      content: "${escapeCssString(headerText)}";
      font-family: "Microsoft YaHei", "PingFang SC", "Noto Sans SC", "SimSun", sans-serif;
      font-size: 8.5pt;
      color: #71717a;
      vertical-align: bottom;
      padding-bottom: 6pt;
    }`);
  }
  if (footerText !== '') {
    pageMarginBoxes.push(`
    @bottom-left {
      content: "${escapeCssString(footerText)}";
      font-family: "Microsoft YaHei", "PingFang SC", "Noto Sans SC", "SimSun", sans-serif;
      font-size: 8.5pt;
      color: #71717a;
      vertical-align: top;
      padding-top: 6pt;
    }`);
  }
  if (opts.showPageNumbers) {
    const posRule = footerText !== '' ? '@bottom-right' : '@bottom-center';
    pageMarginBoxes.push(`
    ${posRule} {
      content: "第 " counter(page) " 页 / 共 " counter(pages) " 页";
      font-family: "Microsoft YaHei", "PingFang SC", "Noto Sans SC", "SimSun", sans-serif;
      font-size: 8.5pt;
      color: #71717a;
      vertical-align: top;
      padding-top: 6pt;
    }`);
  }

  const cleanBody = sanitizeWordBodyHtml(bodyHtml);

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<title>${escapeHtml(title)}</title>
<style>
  @page {
    size: ${paperCss} ${orientationCss};
    margin: ${opts.marginTopMm}mm ${opts.marginRightMm}mm ${opts.marginBottomMm}mm ${opts.marginLeftMm}mm;${pageMarginBoxes.join('')}
  }
  * {
    box-sizing: border-box;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #18181b;
    font-family: "Microsoft YaHei", "PingFang SC", "Noto Sans SC", "SimSun", sans-serif;
    font-size: 11pt;
    line-height: 1.65;
    word-break: break-word;
  }
  .kaijuan-word-print-body h1 {
    font-size: 20pt;
    font-weight: 700;
    line-height: 1.35;
    margin: 0.45em 0 0.4em;
    break-after: avoid;
    page-break-after: avoid;
  }
  .kaijuan-word-print-body h2 {
    font-size: 15pt;
    font-weight: 700;
    line-height: 1.4;
    margin: 0.65em 0 0.35em;
    break-after: avoid;
    page-break-after: avoid;
  }
  .kaijuan-word-print-body h3 {
    font-size: 12.5pt;
    font-weight: 600;
    line-height: 1.45;
    margin: 0.55em 0 0.3em;
    break-after: avoid;
    page-break-after: avoid;
  }
  .kaijuan-word-print-body p {
    margin: 0 0 0.5em;
    orphans: 2;
    widows: 2;
  }
  .kaijuan-word-print-body ul {
    list-style-type: disc;
    padding-left: 1.6em;
    margin: 0.35em 0 0.6em;
  }
  .kaijuan-word-print-body ol {
    list-style-type: decimal;
    padding-left: 1.6em;
    margin: 0.35em 0 0.6em;
  }
  .kaijuan-word-print-body li {
    margin: 0.16em 0;
  }
  .kaijuan-word-print-body li > p {
    margin: 0;
  }
  .kaijuan-word-print-body blockquote {
    border-left: 3px solid #93c5fd;
    padding-left: 0.9em;
    color: #52525b;
    margin: 0.5em 0;
  }
  .kaijuan-word-print-body pre {
    background: #f4f4f5;
    border-radius: 4px;
    padding: 8px 10px;
    font-family: Consolas, "Courier New", monospace;
    font-size: 9.5pt;
    white-space: pre-wrap;
    margin: 0.5em 0;
  }
  .kaijuan-word-print-body a {
    color: #0563c1;
    text-decoration: underline;
  }
  .kaijuan-word-print-body img {
    max-width: 100%;
    height: auto;
    display: inline-block;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .kaijuan-word-print-body table {
    border-collapse: collapse;
    table-layout: fixed;
    width: 100%;
    margin: 0.6em 0;
  }
  .kaijuan-word-print-body thead {
    display: table-header-group;
  }
  .kaijuan-word-print-body tr {
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .kaijuan-word-print-body td,
  .kaijuan-word-print-body th {
    border: 1px solid #a1a1aa;
    padding: 5px 7px;
    vertical-align: middle;
  }
  .kaijuan-word-print-body th {
    background-color: #f4f4f5;
    font-weight: 600;
  }
  .kaijuan-word-print-body td > p,
  .kaijuan-word-print-body th > p {
    margin: 0;
  }
  .kaijuan-word-print-body sub {
    font-size: 0.75em;
    vertical-align: sub;
  }
  .kaijuan-word-print-body sup {
    font-size: 0.75em;
    vertical-align: super;
  }
</style>
</head>
<body>
<article class="kaijuan-word-print-body">
${cleanBody}
</article>
</body>
</html>`;

  return {
    html,
    paperSize: opts.paperSize,
    landscape: opts.orientation === 'landscape',
    headerText,
    footerText,
    showPageNumbers: opts.showPageNumbers,
  };
}
