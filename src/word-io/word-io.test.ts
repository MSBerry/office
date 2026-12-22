import { describe, expect, it } from 'vitest';
import {
  astToDocxBytes,
  astToEditorHtml,
  astToMdBytes,
  astToTxtBytes,
  createBlankWordAst,
  docxBytesToAst,
  editorHtmlToAst,
  mdBytesToAst,
  scanDocxBytes,
  txtBytesToAst,
  type KaijuanDocAst,
} from './index.ts';

// 1x1 最小合法 PNG
const TINY_PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('src/word-io 核心转换与探测', () => {
  it('scanDocxBytes 精准区分正常 .docx、加密 OLE2 与损坏文件', async () => {
    expect(scanDocxBytes(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0])).kind).toBe(
      'encrypted',
    );
    expect(scanDocxBytes(new TextEncoder().encode('not-a-zip')).kind).toBe('corrupt');

    const okBytes = await astToDocxBytes(createBlankWordAst());
    expect(scanDocxBytes(okBytes)).toEqual({ kind: 'ok', features: [] });
  });

  it('DOCX <-> AST <-> Editor HTML 完整往返保留标题、样式、列表、合并表格、超链接、图片与页眉页脚', async () => {
    const ast: KaijuanDocAst = {
      page: {
        widthMm: 210,
        heightMm: 297,
        marginTopMm: 25.4,
        marginBottomMm: 25.4,
        marginLeftMm: 31.8,
        marginRightMm: 31.8,
      },
      headerText: '开卷办公页眉',
      footerText: '机密页脚',
      blocks: [
        {
          kind: 'paragraph',
          headingLevel: 1,
          align: 'center',
          inlines: [{ kind: 'text', text: '季度评审报告', bold: true, colorHex: '#1F4E79' }],
        },
        {
          kind: 'paragraph',
          firstLineIndentPt: 24,
          lineSpacing: 1.5,
          inlines: [
            { kind: 'text', text: '正文包含', fontFamily: '宋体', fontSizePt: 12 },
            { kind: 'text', text: '高亮重点', italic: true, underline: true, highlight: 'yellow' },
            { kind: 'text', text: '开卷主页', linkUrl: 'https://github.com/MSBerry/office' },
          ],
        },
        {
          kind: 'paragraph',
          list: { kind: 'bullet', level: 0 },
          inlines: [{ kind: 'text', text: '无序条目一' }],
        },
        {
          kind: 'paragraph',
          list: { kind: 'ordered', level: 0 },
          inlines: [{ kind: 'text', text: '有序条目一' }],
        },
        {
          kind: 'table',
          rows: [
            [
              {
                colspan: 2,
                fillHex: '#D9E1F2',
                paragraphs: [{ kind: 'paragraph', inlines: [{ kind: 'text', text: '合并表头', bold: true }] }],
              },
            ],
            [
              { paragraphs: [{ kind: 'paragraph', inlines: [{ kind: 'text', text: '研发部' }] }] },
              { paragraphs: [{ kind: 'paragraph', inlines: [{ kind: 'text', text: '¥88,000.00' }] }] },
            ],
          ],
        },
        {
          kind: 'paragraph',
          inlines: [{ kind: 'image', dataBase64: TINY_PNG_B64, mimeType: 'image/png', widthPx: 64, heightPx: 64 }],
        },
      ],
    };

    const html = astToEditorHtml(ast);
    expect(html).toContain('<h1');
    expect(html).toContain('colspan="2"');
    expect(html).toContain('data:image/png;base64,');

    const backAst = editorHtmlToAst(html, ast);
    const docxBytes = await astToDocxBytes(backAst);
    const reopened = docxBytesToAst(docxBytes);

    expect(reopened.headerText).toBe('开卷办公页眉');
    expect(reopened.footerText).toBe('机密页脚');
    const json = JSON.stringify(reopened);
    expect(json).toContain('季度评审报告');
    expect(json).toContain('高亮重点');
    expect(json).toContain('https://github.com/MSBerry/office');
    expect(json).toContain('合并表头');
    expect(json).toContain('¥88,000.00');
    expect(json).toContain('"kind":"image"');
  });

  it('GB18030 / UTF-8 BOM 纯文本与 GFM Markdown 双向转换无乱码', () => {
    const rawText = '第一行：生僻字 镕、喆、堃\r\n第二行：测试';
    const gbkBytes = astToTxtBytes(
      { ...createBlankWordAst(), blocks: [{ kind: 'paragraph', inlines: [{ kind: 'text', text: rawText }] }] },
      'gb18030',
    );
    const decoded = txtBytesToAst(gbkBytes);
    expect(decoded.encoding).toBe('gb18030');
    expect(JSON.stringify(decoded.ast)).toContain('镕、喆、堃');

    const mdSrc = '# 标题\n\n包含 **加粗** 和 [链接](https://example.com)\n\n| 列1 | 列2 |\n| --- | --- |\n| 值A | 值B |\n';
    const parsedMd = mdBytesToAst(new TextEncoder().encode(mdSrc));
    expect(parsedMd.ast.blocks.some((b) => b.kind === 'table')).toBe(true);
    const outMd = new TextDecoder().decode(astToMdBytes(parsedMd.ast, 'utf-8'));
    expect(outMd).toContain('# 标题');
    expect(outMd).toContain('**加粗**');
    expect(outMd).toContain('| 值A | 值B |');
  });

  it('W2 纵向跨行合并（rowspan <-> w:vMerge）、上下标（sub/sup）与首行缩进/行距完整往返', async () => {
    const ast: KaijuanDocAst = {
      ...createBlankWordAst(),
      headerText: 'W2 页眉验证',
      footerText: 'W2 页脚验证',
      blocks: [
        {
          kind: 'paragraph',
          firstLineIndentPt: 24,
          lineSpacing: 1.5,
          inlines: [
            { kind: 'text', text: '化学式 H', fontSizePt: 12 },
            { kind: 'text', text: '2', sub: true, fontSizePt: 12 },
            { kind: 'text', text: 'O 与面积 m', fontSizePt: 12 },
            { kind: 'text', text: '2', sup: true, fontSizePt: 12 },
          ],
        },
        {
          kind: 'table',
          rows: [
            [
              {
                rowspan: 2,
                fillHex: '#D9E1F2',
                paragraphs: [{ kind: 'paragraph', inlines: [{ kind: 'text', text: '跨两行分组', bold: true }] }],
              },
              { paragraphs: [{ kind: 'paragraph', inlines: [{ kind: 'text', text: '子项 A' }] }] },
            ],
            [
              { paragraphs: [{ kind: 'paragraph', inlines: [{ kind: 'text', text: '子项 B' }] }] },
            ],
          ],
        },
      ],
    };

    const html = astToEditorHtml(ast);
    expect(html).toContain('<sub>');
    expect(html).toContain('<sup>');
    expect(html).toContain('rowspan="2"');

    const roundAst = editorHtmlToAst(html, ast);
    const bytes = await astToDocxBytes(roundAst);
    const reopened = docxBytesToAst(bytes);

    expect(reopened.headerText).toBe('W2 页眉验证');
    expect(reopened.footerText).toBe('W2 页脚验证');
    const p0 = reopened.blocks[0];
    expect(p0?.kind).toBe('paragraph');
    if (p0?.kind === 'paragraph') {
      expect(p0.firstLineIndentPt).toBe(24);
      expect(p0.lineSpacing).toBe(1.5);
      expect(p0.inlines.some((i) => i.kind === 'text' && i.sub === true && i.text === '2')).toBe(true);
      expect(p0.inlines.some((i) => i.kind === 'text' && i.sup === true && i.text === '2')).toBe(true);
    }

    const tbl = reopened.blocks[1];
    expect(tbl?.kind).toBe('table');
    if (tbl?.kind === 'table') {
      expect(tbl.rows).toHaveLength(2);
      expect(tbl.rows[0]?.[0]?.rowspan).toBe(2);
      expect(tbl.rows[0]?.[0]?.fillHex).toBe('#D9E1F2');
      expect(tbl.rows[1]).toHaveLength(1);
      expect(JSON.stringify(tbl.rows[1]?.[0])).toContain('子项 B');
    }
  });
});
