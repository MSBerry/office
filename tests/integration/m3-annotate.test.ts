// M3 真实 PDFium 引擎集成测试：
// 1. 带数字签名 PDF 添加批注后走增量保存：原字节前缀 100% 不变且重开能读回批注；
// 2. 签名图案图章压平写入页面内容流后，重开不再存在可拖动的 stamp 批注；
// 3. 15 页文档同时写中文水印 + 中文页码：单一共享思源黑体子集增量 < 200 KB，且 PDFium 可提取全文。
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from '@cantoo/pdf-lib';
import { localEngine } from '@embedpdf/engine';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { atomicWriteFile } from '../../src/main/atomic-write.ts';
import { applyPageNumbersToPdf, applyWatermarkToPdf } from '../../src/main/pdf-content-stamp.ts';

const SAMPLES = process.env.KAIJUAN_SAMPLES ?? 'F:/tmp/kaijuan-samples';
const CONTRACT_PDF = join(SAMPLES, 'wps', 'contract.pdf');
const ARXIV_PDF = join(SAMPLES, 'public', 'arxiv-attention.pdf');
const SIGNED_PDF = join(SAMPLES, 'generated', 'signed.pdf');
const NOTO_FONT = join(process.cwd(), 'node_modules/@embedpdf/fonts-sc/fonts/NotoSansHans-Regular.otf');

const MISSING = [CONTRACT_PDF, ARXIV_PDF, SIGNED_PDF].filter((p) => !existsSync(p));
if (MISSING.length > 0) {
  console.warn(`[m3-annotate.test] 跳过样本集成测试，缺少以下样本文件:\n  - ${MISSING.join('\n  - ')}`);
}

const describeWithSamples = MISSING.length === 0 ? describe : describe.skip;

describeWithSamples('M3 真实 PDFium 批注、签名压平、水印与页码', () => {
  let workDir: string;

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), 'kaijuan-m3-int-'));
  });

  afterAll(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  // 钉住带数字签名文档仅加批注并增量保存时，原文件字节前缀一字未变且批注持久化
  it('带数字签名 PDF 添加批注并增量保存，原文件字节前缀不变且重开批注仍在', async () => {
    const noto = new Uint8Array(readFileSync(NOTO_FONT));
    const engine = localEngine({
      runtime: { prefer: 'wasm' },
      signedDocumentPolicy: 'permit',
      fallbackFonts: [{ key: 'noto-sc', familyName: 'Noto Sans SC', data: noto }],
    });
    const outPath = join(workDir, 'signed-annotated.pdf');
    try {
      const origBytes = new Uint8Array(readFileSync(SIGNED_PDF));
      const doc = await engine.open({ kind: 'bytes', bytes: origBytes }, { scope: ['*'] });
      const { pages } = await doc.pages.list();
      await doc.page(pages[0]!.ref).annotations.create({
        subtype: 'free-text',
        box: { x: 80, y: 80, width: 220, height: 32 },
        contents: 'M3 审核意见：请核对金额',
        fontFamily: 'noto-sc',
        fontSize: 12,
      });
      const incBytes = await doc.download({ mode: 'incremental' });
      await doc.close();

      expect(incBytes.byteLength).toBeGreaterThan(origBytes.byteLength);
      expect(Buffer.compare(Buffer.from(incBytes.subarray(0, origBytes.byteLength)), Buffer.from(origBytes))).toBe(0);

      expect(atomicWriteFile(outPath, incBytes, { force: true }).ok).toBe(true);
      const reopened = await engine.open({ kind: 'bytes', bytes: new Uint8Array(readFileSync(outPath)) }, { scope: ['*'] });
      const reopenedPages = await reopened.pages.list();
      const { annotations } = await reopened.page(reopenedPages.pages[0]!.ref).annotations.list();
      expect(annotations.some((a) => a.subtype === 'free-text' && a.contents === 'M3 审核意见：请核对金额')).toBe(true);
      await reopened.close();
    } finally {
      await engine.destroy();
    }
  }, 30_000);

  // 钉住签名图案图章在压平保存后变成页面内容流，重开不再存在可拖动的 stamp 批注
  it('签名图案图章压平写入页面内容后，重开文档不再残留可拖动批注', async () => {
    const engine = localEngine({ runtime: { prefer: 'wasm' }, signedDocumentPolicy: 'permit' });
    const outPath = join(workDir, 'signed-flattened.pdf');
    const tinyPng = new Uint8Array(
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAFklEQVR42mNkYGBg+M+ABzAyMDIwAAAIpAEB5r7jJwAAAABJRU5ErkJggg==',
        'base64',
      ),
    );
    try {
      const srcBytes = new Uint8Array(readFileSync(CONTRACT_PDF));
      const doc = await engine.open({ kind: 'bytes', bytes: srcBytes }, { scope: ['*'] });
      const { pages } = await doc.pages.list();
      const p0 = pages[0]!.ref;
      const created = await doc.page(p0).annotations.create(
        {
          subtype: 'stamp',
          box: { x: 100, y: 100, width: 120, height: 48 },
          subject: 'kaijuan:signature',
        },
        { resources: { appearance: tinyPng } },
      );

      const beforeList = await doc.page(p0).annotations.list();
      expect(beforeList.annotations.some((a) => a.subject === 'kaijuan:signature')).toBe(true);

      await doc.page(p0).annotations.flatten([created.annotation.ref]);
      const outBytes = await doc.download({ mode: 'rewrite' });
      await doc.close();

      expect(atomicWriteFile(outPath, outBytes, { force: true }).ok).toBe(true);
      const reopened = await engine.open({ kind: 'bytes', bytes: new Uint8Array(readFileSync(outPath)) }, { scope: ['*'] });
      const rp = await reopened.pages.list();
      const afterList = await reopened.page(rp.pages[0]!.ref).annotations.list();
      expect(afterList.annotations.some((a) => a.subject === 'kaijuan:signature')).toBe(false);
      await reopened.close();
    } finally {
      await engine.destroy();
    }
  }, 30_000);

  // 钉住 15 页论文同时加中文水印 + 中文页码使用单一共享思源黑体子集，体积增量 < 200 KB 且 PDFium 可提取文字
  it('15 页文档写入中文水印与页码体积增量小于 200 KB 且 PDFium 可提取全文', async () => {
    const noto = new Uint8Array(readFileSync(NOTO_FONT));
    const srcBytes = new Uint8Array(readFileSync(ARXIV_PDF));
    const baseBytes = await (await PDFDocument.load(srcBytes)).save();

    const withWm = await applyWatermarkToPdf(
      srcBytes,
      {
        kind: 'text',
        text: '内部机密 严禁外传',
        fontSize: 36,
        color: '#cc0000',
        opacity: 0.25,
        angle: 35,
        tile: true,
      },
      noto,
    );
    const withBoth = await applyPageNumbersToPdf(
      withWm,
      {
        template: '第 {n} 页 共 {total} 页',
        position: 'bottom-center',
        startNumber: 1,
        fontSize: 10,
        color: '#333333',
      },
      noto,
    );

    const deltaKb = (withBoth.byteLength - baseBytes.byteLength) / 1024;
    expect(deltaKb).toBeLessThan(200);

    const engine = localEngine({ runtime: { prefer: 'wasm' }, signedDocumentPolicy: 'permit' });
    try {
      const doc = await engine.open({ kind: 'bytes', bytes: withBoth }, { scope: ['*'] });
      const { pages, pageCount } = await doc.pages.list();
      expect(pageCount).toBe(15);
      const t1 = await doc.page(pages[0]!.ref).text.get();
      const t15 = await doc.page(pages[14]!.ref).text.get();
      expect(t1.text).toContain('内部机密');
      expect(t1.text).toContain('第 1 页 共 15 页');
      expect(t15.text).toContain('第 15 页 共 15 页');
      await doc.close();
    } finally {
      await engine.destroy();
    }
  }, 30_000);
});
