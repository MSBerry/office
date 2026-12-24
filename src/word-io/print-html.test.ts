import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createBlankWordAst } from '../shared/word.ts';
import { docxBytesToAst } from './docx-io.ts';
import { astToEditorHtml } from './html-codec.ts';
import { buildWordPrintHtml, sanitizeWordBodyHtml } from './print-html.ts';

const SAMPLES = process.env.KAIJUAN_SAMPLES ?? 'F:/tmp/kaijuan-samples';
const STYLES_DOCX = join(SAMPLES, 'word', 'generated', 'styles-matrix.docx');

describe('buildWordPrintHtml', () => {
  it('按纸张、方向、页边距、页眉页脚与页码输出合规 @page CSS', () => {
    const ast = createBlankWordAst();
    ast.headerText = '开卷办公 · 机密公文';
    ast.footerText = '仅供内部评审';

    const out = buildWordPrintHtml(
      '<h1>年度规划</h1><p style="text-indent: 24pt">正文内容</p>',
      ast,
      {
        paperSize: 'A3',
        orientation: 'landscape',
        marginTopMm: 15,
        marginBottomMm: 15,
        marginLeftMm: 20,
        marginRightMm: 20,
        showHeader: true,
        showFooter: true,
        showPageNumbers: true,
      },
      '年度规划',
    );

    expect(out.paperSize).toBe('A3');
    expect(out.landscape).toBe(true);
    expect(out.html).toContain('size: A3 landscape;');
    expect(out.html).toContain('margin: 15mm 20mm 15mm 20mm;');
    expect(out.html).toContain('@top-right');
    expect(out.html).toContain('开卷办公 · 机密公文');
    expect(out.html).toContain('@bottom-left');
    expect(out.html).toContain('仅供内部评审');
    expect(out.html).toContain('@bottom-right');
    expect(out.html).toContain('counter(page)');
    expect(out.html).toContain('counter(pages)');
  });

  it('关闭页眉/页脚/页码时隐藏对应 @page 边距框并钳位极端边距', () => {
    const ast = createBlankWordAst();
    ast.headerText = '不应出现';
    const out = buildWordPrintHtml('<p>测试</p>', ast, {
      marginTopMm: 1,
      marginBottomMm: 120,
      showHeader: false,
      showFooter: false,
      showPageNumbers: false,
    });

    expect(out.html).toContain('margin: 5mm 31.8mm 60mm 31.8mm;');
    expect(out.html).not.toContain('不应出现');
    expect(out.html).not.toContain('counter(page)');
  });

  it('防御性净化移除 script、iframe、内联事件与 javascript: 协议', () => {
    const dirty =
      '<p onclick="alert(1)">正文<script>evil()</script><a href="javascript:void(0)">链接</a><img src="data:image/png;base64,AA==" onerror="hack()" /></p>';
    const clean = sanitizeWordBodyHtml(dirty);
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('onerror');
    expect(clean).not.toContain('javascript:');
    expect(clean).toContain('data:image/png;base64,AA==');
  });

  it('可完整排版真实 styles-matrix.docx 样本（中文标题、表格与内嵌图片）', () => {
    if (!existsSync(STYLES_DOCX)) return;
    const ast = docxBytesToAst(new Uint8Array(readFileSync(STYLES_DOCX)));
    const html = astToEditorHtml(ast);
    const out = buildWordPrintHtml(html, ast, { paperSize: 'A4', orientation: 'portrait' }, '架构评审');
    expect(out.html).toContain('2026年度技术架构评审报告');
    expect(out.html).toContain('¥128,500.00');
    expect(out.html).toContain('data:image/png;base64,');
    expect(out.html).toContain('size: A4 portrait;');
  });
});
