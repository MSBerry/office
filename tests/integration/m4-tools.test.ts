// M4 真实样本集成测试：
// 1. qpdf AES-256 / AES-128 加密 generated/leak-markers.pdf，并用独立 Python 工具（spike/m0/pdfcheck.py）
//    校验 0 明文标记泄漏（解决 M0 第 4 项 @cantoo/pdf-lib 漏加密问题）、密码生效与去密码完整恢复；
// 2. 真实图文样本（wps/pictures.pdf）压缩体积显著下降且 PDFium 可重开；
// 3. 真实 CMYK 样本（public/pdfjs-cmykjpeg.pdf）压缩严格跳过 CMYK 图片，绝不转 RGB 导致偏色。
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localEngine } from '@embedpdf/engine';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COMPRESS_PRESETS, compressPdfBytes } from '../../src/main/pdf-compress.ts';
import { decryptPdfWithQpdf, encryptPdfWithQpdf, resolveQpdfExecutable } from '../../src/main/qpdf.ts';

const SAMPLES = process.env.KAIJUAN_SAMPLES ?? 'F:/tmp/kaijuan-samples';
const LEAK_PDF = join(SAMPLES, 'generated', 'leak-markers.pdf');
const PICTURES_PDF = join(SAMPLES, 'wps', 'pictures.pdf');
const CMYK_PDF = join(SAMPLES, 'public', 'pdfjs-cmykjpeg.pdf');
const PDFCHECK = join(process.cwd(), 'spike/m0/pdfcheck.py');

const KAIJUAN_MARKERS = [
  'KAIJUAN-SECRET-TITLE',
  'KAIJUAN-SECRET-AUTHOR',
  'KAIJUAN-SECRET-NOTE',
  'KAIJUAN-SECRET-BOOKMARK',
  'KAIJUAN-SECRET-BODY',
  'KAIJUAN-SECRET-LANG',
];

const MISSING = [LEAK_PDF, PICTURES_PDF, CMYK_PDF].filter((p) => !existsSync(p));
if (MISSING.length > 0) {
  console.warn(`[m4-tools.test] 跳过样本集成测试，缺少以下样本文件:\n  - ${MISSING.join('\n  - ')}`);
}

const describeWithSamples = MISSING.length === 0 ? describe : describe.skip;

function runPdfCheck(cmd: string, ...args: string[]): Record<string, unknown> {
  const out = execFileSync('python', [PDFCHECK, cmd, ...args], { encoding: 'utf8' });
  return JSON.parse(out) as Record<string, unknown>;
}

describeWithSamples('M4 真实样本加密（独立工具验明文）、压缩与 CMYK 保护', () => {
  let workDir: string;

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), 'kaijuan-m4-int-'));
  });

  afterAll(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  // 钉住 qpdf AES-256 与 AES-128 加密后独立 pdfcheck 查 6 个明文标记均为 0 泄漏，且去密码后完整恢复
  it('qpdf AES-256 与 AES-128 加密经独立 pdfcheck 核对 0 明文泄漏且可完整去密码', async () => {
    expect(existsSync(resolveQpdfExecutable())).toBe(true);

    for (const compat of [false, true]) {
      const label = compat ? 'aes128' : 'aes256';
      const encPath = join(workDir, `leak-${label}.pdf`);
      const decPath = join(workDir, `leak-${label}-dec.pdf`);

      await encryptPdfWithQpdf(LEAK_PDF, encPath, {
        openPassword: 'open-pw-2026',
        ownerPassword: 'owner-pw-2026',
        compatOldReaders: compat,
        forbidPrint: true,
        forbidCopy: true,
        forbidModify: true,
      });

      const leak = runPdfCheck('leak', encPath, ...KAIJUAN_MARKERS) as { found: string[] };
      expect(leak.found).toEqual([]);

      const encInfo = runPdfCheck('enc', encPath, 'open-pw-2026') as {
        needsPassword: boolean;
        authOk: boolean;
        repaired: boolean;
      };
      expect(encInfo.needsPassword).toBe(true);
      expect(encInfo.authOk).toBe(true);
      expect(encInfo.repaired).toBe(false);

      await decryptPdfWithQpdf(encPath, decPath, 'open-pw-2026');
      const decInfo = runPdfCheck('enc', decPath, '') as { needsPassword: boolean; repaired: boolean };
      expect(decInfo.needsPassword).toBe(false);
      expect(decInfo.repaired).toBe(false);
    }
  }, 30_000);

  // 钉住真实图文样本压缩后显著变小并可由 PDFium 重新打开，且 CMYK 样本严守不转 RGB 原则
  it('图文样本压缩后体积显著下降且 CMYK 样本原样跳过不偏色', async () => {
    const picBytes = new Uint8Array(readFileSync(PICTURES_PDF));
    const picRes = await compressPdfBytes(picBytes, COMPRESS_PRESETS.medium);
    expect(picRes.worthWriting).toBe(true);
    expect(picRes.afterBytes).toBeLessThan(picRes.beforeBytes);

    const engine = localEngine({ runtime: { prefer: 'wasm' } });
    try {
      const doc = await engine.open({ kind: 'bytes', bytes: picRes.out }, { scope: ['*'] });
      expect((await doc.pages.list()).pageCount).toBeGreaterThan(0);
      await doc.close();
    } finally {
      await engine.destroy();
    }

    const cmykBytes = new Uint8Array(readFileSync(CMYK_PDF));
    const cmykRes = await compressPdfBytes(cmykBytes, COMPRESS_PRESETS.strong);
    expect(cmykRes.stats.skippedColorSpace).toBeGreaterThan(0);
    expect(cmykRes.stats.recoded).toBe(0);
  }, 30_000);
});
