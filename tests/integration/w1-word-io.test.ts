import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  astToDocxBytes,
  astToEditorHtml,
  docxBytesToAst,
  editorHtmlToAst,
  mdBytesToAst,
  scanDocxBytes,
  txtBytesToAst,
} from '../../src/word-io/index.ts';

const WORD_SAMPLES = join(process.env.KAIJUAN_SAMPLES ?? 'F:/tmp/kaijuan-samples', 'word');
const hasSamples = existsSync(join(WORD_SAMPLES, 'generated', 'styles-matrix.docx'));

describe.skipIf(!hasSamples)('W1 真实 WPS 与 python-docx 文字样本集成测试', () => {
  it('13 份边界与正常 .docx/.docm 样本扫描 100% 精准无误报', () => {
    const cases: Array<[string, 'ok' | 'encrypted' | 'corrupt', string[]?]> = [
      ['generated/styles-matrix.docx', 'ok', []],
      ['generated/long-100p.docx', 'ok', []],
      ['wps/wps-official-doc.docx', 'ok', []],
      ['wps/wps-contract.docx', 'ok', []],
      ['wps/wps-encrypted.docx', 'encrypted'],
      ['edge/encrypted.docx', 'encrypted'],
      ['edge/corrupt.docx', 'corrupt'],
      ['edge/with-track-changes.docx', 'ok', ['审阅修订']],
      ['edge/with-comments.docx', 'ok', ['批注']],
      ['edge/with-omml-math.docx', 'ok', ['数学公式']],
      ['edge/with-smartart.docx', 'ok', ['SmartArt 图形']],
      ['edge/with-textbox.docx', 'ok', ['文本框']],
      ['edge/with-macro.docm', 'ok', ['VBA 宏']],
    ];
    for (const [rel, expectedKind, mustHave] of cases) {
      const scan = scanDocxBytes(new Uint8Array(readFileSync(join(WORD_SAMPLES, rel))));
      expect(scan.kind, rel).toBe(expectedKind);
      if (mustHave !== undefined) {
        if (mustHave.length === 0) expect(scan.features, rel).toEqual([]);
        else expect(scan.features, rel).toEqual(expect.arrayContaining(mustHave));
      }
    }
  });

  it('styles-matrix.docx 与真 WPS 公文/合同经 AST <-> HTML 往返后保留正文、表格、图片与页眉', async () => {
    const stylesRaw = new Uint8Array(readFileSync(join(WORD_SAMPLES, 'generated/styles-matrix.docx')));
    const ast1 = docxBytesToAst(stylesRaw);
    const html1 = astToEditorHtml(ast1);
    const ast2 = editorHtmlToAst(html1, ast1);
    const outBytes = await astToDocxBytes(ast2);
    const reopened = docxBytesToAst(outBytes);
    const dump = JSON.stringify(reopened);
    expect(dump).toContain('2026年度技术架构评审报告');
    expect(dump).toContain('¥128,500.00');
    expect(dump).toContain('"kind":"image"');
    expect(reopened.headerText).toContain('阶段三技术验证页眉');

    const wpsContractRaw = new Uint8Array(readFileSync(join(WORD_SAMPLES, 'wps/wps-contract.docx')));
    const wpsAst = docxBytesToAst(wpsContractRaw);
    const wpsOut = await astToDocxBytes(editorHtmlToAst(astToEditorHtml(wpsAst), wpsAst));
    expect(JSON.stringify(docxBytesToAst(wpsOut))).toContain('甲方（盖章）');
  });

  it('GB18030 中文 TXT 与 GFM Markdown 真实样本读取零乱码', () => {
    const gbk = txtBytesToAst(new Uint8Array(readFileSync(join(WORD_SAMPLES, 'text/gbk-notice.txt'))));
    expect(gbk.encoding).toBe('gb18030');
    expect(JSON.stringify(gbk.ast)).toContain('镕、喆、堃');

    const md = mdBytesToAst(new Uint8Array(readFileSync(join(WORD_SAMPLES, 'text/gfm-spec.md'))));
    expect(md.ast.blocks.some((b) => b.kind === 'table')).toBe(true);
    expect(JSON.stringify(md.ast)).toContain('开卷办公 Markdown 规范样本');
  });
});
