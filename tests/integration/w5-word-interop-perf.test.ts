/**
 * W5 长文档性能基准与独立 python-docx / XML 全量互操作回归测试：
 * - 验证 100 页 / 6.4 万字 + 20 张表格长文档（long-100p.docx）完整往返与打印 HTML 远低于性能预算；
 * - 将 4 份核心真实样本（全样式矩阵、100 页长文档、真 WPS 公文、真 WPS 合同）
 *   经生产级 docxBytesToAst -> astToEditorHtml -> editorHtmlToAst -> astToDocxBytes 往返写出；
 * - 调用独立 Python verify_interop.py 逐项做 zipfile + XML 语法 + python-docx 交叉校验。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import {
  astToDocxBytes,
  astToEditorHtml,
  buildWordPrintHtml,
  DEFAULT_WORD_PRINT_OPTIONS,
  docxBytesToAst,
  editorHtmlToAst,
} from '../../src/word-io/index.ts';

const WORD_SAMPLES = join(process.env.KAIJUAN_SAMPLES ?? 'F:/tmp/kaijuan-samples', 'word');
const hasSamples =
  existsSync(join(WORD_SAMPLES, 'generated', 'long-100p.docx')) &&
  existsSync(join(WORD_SAMPLES, 'wps', 'wps-contract.docx'));

describe.skipIf(!hasSamples)('W5 长文档性能与独立 python-docx/XML 全量互操作回归', () => {
  it('100 页长文档（6.4 万字 + 20 张表）解析/编解码/写出/打印 HTML 均远低于预算', async () => {
    const raw = new Uint8Array(readFileSync(join(WORD_SAMPLES, 'generated', 'long-100p.docx')));

    const t0 = performance.now();
    const ast1 = docxBytesToAst(raw);
    const parseMs = performance.now() - t0;

    const t1 = performance.now();
    const html = astToEditorHtml(ast1);
    const toHtmlMs = performance.now() - t1;

    const t2 = performance.now();
    const ast2 = editorHtmlToAst(html, ast1);
    const fromHtmlMs = performance.now() - t2;

    const t3 = performance.now();
    const outBytes = await astToDocxBytes(ast2);
    const toDocxMs = performance.now() - t3;

    const t4 = performance.now();
    const printed = buildWordPrintHtml(html, ast2, DEFAULT_WORD_PRINT_OPTIONS, 'long-100p');
    const printHtmlMs = performance.now() - t4;

    expect(ast1.blocks.length).toBeGreaterThanOrEqual(500);
    expect(ast2.blocks.filter((b) => b.kind === 'table').length).toBeGreaterThanOrEqual(20);
    expect(outBytes.byteLength).toBeGreaterThan(10_000);
    expect(printed.html.length).toBeGreaterThan(50_000);

    expect(parseMs).toBeLessThan(1000);
    expect(toHtmlMs).toBeLessThan(500);
    expect(fromHtmlMs).toBeLessThan(500);
    expect(toDocxMs).toBeLessThan(1500);
    expect(printHtmlMs).toBeLessThan(500);
  }, 30_000);

  it('4 份核心真实样本经生产管道往返写出并通过独立 Python zipfile/XML/python-docx 校验', async () => {
    const workDir = mkdtempSync(join(tmpdir(), 'kaijuan-w5-interop-'));
    try {
      const files: Array<[string, string]> = [
        ['styles-matrix.docx', join(WORD_SAMPLES, 'generated', 'styles-matrix.docx')],
        ['long-100p.docx', join(WORD_SAMPLES, 'generated', 'long-100p.docx')],
        ['wps-official-doc.docx', join(WORD_SAMPLES, 'wps', 'wps-official-doc.docx')],
        ['wps-contract.docx', join(WORD_SAMPLES, 'wps', 'wps-contract.docx')],
      ];

      for (const [outName, srcPath] of files) {
        const raw = new Uint8Array(readFileSync(srcPath));
        const ast1 = docxBytesToAst(raw);
        const html = astToEditorHtml(ast1);
        const ast2 = editorHtmlToAst(html, ast1);
        const outBytes = await astToDocxBytes(ast2);
        writeFileSync(join(workDir, outName), outBytes);
      }

      const stdout = execFileSync(
        'python',
        [join(process.cwd(), 'tools', 'samples', 'word', 'verify_interop.py'), '--out-dir', workDir],
        { encoding: 'utf8', timeout: 60_000 },
      );
      const report = JSON.parse(stdout) as {
        all_ok: boolean;
        python_docx: Record<string, { ok: boolean; errors?: string[]; paragraphs?: number; tables?: number }>;
      };
      expect(report.all_ok).toBe(true);
      expect(Object.keys(report.python_docx)).toHaveLength(4);
      expect(report.python_docx['long-100p.docx']?.tables).toBeGreaterThanOrEqual(20);
    } finally {
      rmSync(workDir, { recursive: true, force: true });
    }
  }, 30_000);
});
