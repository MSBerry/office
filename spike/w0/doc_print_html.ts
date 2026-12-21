/**
 * W0 #7 原型：将 KaijuanDocAst 转为高精度打印 HTML/CSS，供 Electron webContents.printToPDF() 输出矢量 PDF。
 */
import type { DocBlock, DocInline, DocParagraphBlock, KaijuanDocAst } from './docx_roundtrip.ts';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderInline(inl: DocInline): string {
  if (inl.kind === 'image') {
    return `<img src="data:${inl.mimeType};base64,${inl.dataBase64}" style="width:${inl.widthPx}px;height:${inl.heightPx}px;max-width:100%;height:auto;vertical-align:middle;" />`;
  }
  const css: string[] = [];
  if (inl.fontFamily) css.push(`font-family:"${inl.fontFamily.replace(/"/g, '')}","Microsoft YaHei","SimSun",sans-serif;`);
  if (inl.fontSizePt) css.push(`font-size:${inl.fontSizePt}pt;`);
  if (inl.bold) css.push('font-weight:700;');
  if (inl.italic) css.push('font-style:italic;');
  const decs: string[] = [];
  if (inl.underline) decs.push('underline');
  if (inl.strike) decs.push('line-through');
  if (decs.length > 0) css.push(`text-decoration:${decs.join(' ')};`);
  if (inl.colorHex) css.push(`color:${inl.colorHex};`);
  if (inl.highlight) css.push(`background-color:${inl.highlight};`);

  const inner = esc(inl.text).replace(/\n/g, '<br/>');
  const span = css.length > 0 ? `<span style="${css.join('')}">${inner}</span>` : inner;
  if (inl.linkUrl) {
    return `<a href="${esc(inl.linkUrl)}" style="color:#0563C1;text-decoration:underline;">${span}</a>`;
  }
  return span;
}

function renderParagraph(p: DocParagraphBlock, inList = false): string {
  const css: string[] = [];
  if (p.align) css.push(`text-align:${p.align};`);
  if (p.firstLineIndentPt) css.push(`text-indent:${p.firstLineIndentPt}pt;`);
  if (p.lineSpacing) css.push(`line-height:${p.lineSpacing};`);
  if (p.spaceAfterPt !== undefined) css.push(`margin-bottom:${p.spaceAfterPt}pt;`);

  const content = p.inlines.map(renderInline).join('') || '&nbsp;';
  const styleAttr = css.length > 0 ? ` style="${css.join('')}"` : '';
  if (inList) return `<li${styleAttr}>${content}</li>`;
  if (p.headingLevel) {
    return `<h${p.headingLevel}${styleAttr}>${content}</h${p.headingLevel}>`;
  }
  return `<p${styleAttr}>${content}</p>`;
}

export function astToBodyHtml(ast: KaijuanDocAst): string {
  const out: string[] = [];
  let openList: 'ul' | 'ol' | null = null;
  const closeList = (): void => {
    if (openList) {
      out.push(`</${openList}>`);
      openList = null;
    }
  };

  for (const blk of ast.blocks as DocBlock[]) {
    if (blk.kind === 'paragraph') {
      if (blk.list) {
        const tag = blk.list.kind === 'bullet' ? 'ul' : 'ol';
        if (openList !== tag) {
          closeList();
          openList = tag;
          out.push(`<${tag}>`);
        }
        out.push(renderParagraph(blk, true));
      } else {
        closeList();
        out.push(renderParagraph(blk, false));
      }
    } else if (blk.kind === 'table') {
      closeList();
      const rowsHtml = blk.rows
        .map((row) => {
          const cellsHtml = row
            .map((cell) => {
              const span = `${cell.colspan && cell.colspan > 1 ? ` colspan="${cell.colspan}"` : ''}${cell.rowspan && cell.rowspan > 1 ? ` rowspan="${cell.rowspan}"` : ''}`;
              const bg = cell.fillHex ? ` style="background-color:${cell.fillHex};"` : '';
              const body = cell.paragraphs.map((p) => renderParagraph(p, false)).join('');
              return `<td${span}${bg}>${body}</td>`;
            })
            .join('');
          return `<tr>${cellsHtml}</tr>`;
        })
        .join('');
      out.push(`<table class="doc-table"><tbody>${rowsHtml}</tbody></table>`);
    }
  }
  closeList();
  return out.join('\n');
}

export function buildWordPrintHtml(ast: KaijuanDocAst, title = '文字文档'): string {
  const { widthMm, heightMm, marginTopMm, marginBottomMm, marginLeftMm, marginRightMm } = ast.page;
  const headerHtml = ast.headerText ? `<div class="doc-header">${esc(ast.headerText)}</div>` : '';
  const footerHtml = ast.footerText ? `<div class="doc-footer">${esc(ast.footerText)}</div>` : '';
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<title>${esc(title)}</title>
<style>
  @page {
    size: ${widthMm}mm ${heightMm}mm;
    margin: ${marginTopMm}mm ${marginRightMm}mm ${marginBottomMm}mm ${marginLeftMm}mm;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #fff;
    color: #18181b;
    font-family: "Microsoft YaHei", "SimSun", "Noto Sans SC", sans-serif;
    font-size: 11pt;
    line-height: 1.5;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .doc-header {
    font-size: 9pt;
    color: #71717a;
    border-bottom: 1px solid #e4e4e7;
    padding-bottom: 4pt;
    margin-bottom: 12pt;
    text-align: right;
  }
  .doc-footer {
    font-size: 9pt;
    color: #71717a;
    border-top: 1px solid #e4e4e7;
    padding-top: 4pt;
    margin-top: 16pt;
    text-align: center;
  }
  h1 { font-size: 18pt; margin: 10pt 0 8pt; }
  h2 { font-size: 14pt; margin: 10pt 0 6pt; }
  h3 { font-size: 12pt; margin: 8pt 0 4pt; }
  p { margin: 0 0 6pt; }
  ul, ol { margin: 4pt 0 8pt 20pt; padding: 0; }
  li { margin: 2pt 0; }
  table.doc-table {
    width: 100%;
    border-collapse: collapse;
    margin: 8pt 0;
    table-layout: fixed;
  }
  table.doc-table tr { break-inside: avoid; page-break-inside: avoid; }
  table.doc-table td, table.doc-table th {
    border: 1px solid #a1a1aa;
    padding: 5pt 6pt;
    vertical-align: middle;
    word-break: break-word;
  }
  table.doc-table td p { margin: 0; }
</style>
</head>
<body>
${headerHtml}
${astToBodyHtml(ast)}
${footerHtml}
</body>
</html>`;
}
