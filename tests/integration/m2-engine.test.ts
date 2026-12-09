// M2 真实 PDFium 引擎集成测试：页面旋转/增删/重排保存后重开验证、签名文档增量保存字节前缀保留、合并与拆分。
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localEngine } from '@embedpdf/engine';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { atomicWriteFile } from '../../src/main/atomic-write.ts';
import { uniqueOutputPath } from '../../src/main/output-path.ts';
import { parsePageRange } from '../../src/shared/page-range.ts';
import { planSplitByChunk } from '../../src/shared/split-plan.ts';

const SAMPLES = process.env.KAIJUAN_SAMPLES ?? 'F:/tmp/kaijuan-samples';
const CONTRACT_PDF = join(SAMPLES, 'wps', 'contract.pdf');
const ARXIV_PDF = join(SAMPLES, 'public', 'arxiv-attention.pdf');
const SIGNED_PDF = join(SAMPLES, 'generated', 'signed.pdf');

const MISSING = [CONTRACT_PDF, ARXIV_PDF, SIGNED_PDF].filter((p) => !existsSync(p));
if (MISSING.length > 0) {
  console.warn(`[m2-engine.test] 跳过样本集成测试，缺少以下样本文件:\n  - ${MISSING.join('\n  - ')}`);
}

const describeWithSamples = MISSING.length === 0 ? describe : describe.skip;

describeWithSamples('M2 真实 PDFium 引擎页面整理与保存语义', () => {
  let workDir: string;

  beforeAll(() => {
    workDir = mkdtempSync(join(tmpdir(), 'kaijuan-m2-int-'));
  });

  afterAll(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  // 钉住旋转 + 插入空白页 + 删除 + 重排后 rewrite 保存再重开，页数与旋转角完全持久化
  it('页面旋转、增删与重排后重写保存，重新打开页数与旋转角一致', async () => {
    const engine = localEngine({ runtime: { prefer: 'wasm' }, signedDocumentPolicy: 'permit' });
    const outPath = join(workDir, 'edited.pdf');
    try {
      const srcBytes = new Uint8Array(readFileSync(CONTRACT_PDF));
      const doc = await engine.open({ kind: 'bytes', bytes: srcBytes }, { scope: ['*'] });
      const initial = await doc.pages.list();
      expect(initial.pageCount).toBe(3);

      // 旋转第 1 页到 90°，在第 1 页后插入空白页，删除原最后一页，并把第 1 页移到末尾
      await doc.pages.rotate([initial.pages[0]!.ref], 90);
      await doc.pages.insertBlank({ size: { width: 595, height: 842 }, count: 1 }, { after: initial.pages[0]!.ref });
      await doc.pages.delete([initial.pages[2]!.ref]);
      await doc.pages.reorder([initial.pages[0]!.ref], 'end');

      const outBytes = await doc.download({ mode: 'rewrite' });
      await doc.close();

      const writeRes = atomicWriteFile(outPath, outBytes, { force: true });
      expect(writeRes.ok).toBe(true);

      // 用磁盘写出的字节重新打开验证
      const reopened = await engine.open({ kind: 'bytes', bytes: new Uint8Array(readFileSync(outPath)) }, { scope: ['*'] });
      const after = await reopened.pages.list();
      expect(after.pageCount).toBe(3);
      expect(after.pages[2]!.rotation).toBe(90);
      await reopened.close();
    } finally {
      await engine.destroy();
    }
  }, 30_000);

  // 钉住带数字签名文档走 incremental 保存时，原文件字节前缀 100% 保持不变，不破坏原签名范围
  it('带数字签名 PDF 走增量保存时完整保留原文件字节前缀', async () => {
    const engine = localEngine({ runtime: { prefer: 'wasm' }, signedDocumentPolicy: 'permit' });
    try {
      const origBytes = new Uint8Array(readFileSync(SIGNED_PDF));
      const doc = await engine.open({ kind: 'bytes', bytes: origBytes }, { scope: ['*'] });
      const incBytes = await doc.download({ mode: 'incremental' });
      await doc.close();

      expect(incBytes.byteLength).toBeGreaterThanOrEqual(origBytes.byteLength);
      expect(Buffer.compare(Buffer.from(incBytes.subarray(0, origBytes.byteLength)), Buffer.from(origBytes))).toBe(0);
    } finally {
      await engine.destroy();
    }
  }, 30_000);

  // 钉住多文件合并支持按页码范围截取再拼入，且重开后总页数等于两份输入页数之和
  it('合并多个 PDF 并按页码范围截取后，重开总页数准确', async () => {
    const engine = localEngine({ runtime: { prefer: 'wasm' }, signedDocumentPolicy: 'permit' });
    const outPath = join(workDir, 'merged.pdf');
    try {
      const firstDoc = await engine.open({ kind: 'bytes', bytes: new Uint8Array(readFileSync(CONTRACT_PDF)) }, { scope: ['*'] });
      const secondDoc = await engine.open({ kind: 'bytes', bytes: new Uint8Array(readFileSync(ARXIV_PDF)) }, { scope: ['*'] });
      const secondPages = await secondDoc.pages.list();
      const parsed = parsePageRange('1-3', secondPages.pageCount);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;
      const extracted = await secondDoc.pages.extract(parsed.pages.map((p) => secondPages.pages[p - 1]!.ref));
      await secondDoc.close();

      await firstDoc.pages.insert(extracted, 'end');
      const mergedBytes = await firstDoc.download({ mode: 'rewrite' });
      await firstDoc.close();

      expect(atomicWriteFile(outPath, mergedBytes, { force: true }).ok).toBe(true);
      const reopened = await engine.open({ kind: 'bytes', bytes: new Uint8Array(readFileSync(outPath)) }, { scope: ['*'] });
      expect((await reopened.pages.list()).pageCount).toBe(6);
      await reopened.close();
    } finally {
      await engine.destroy();
    }
  }, 30_000);

  // 钉住按每 N 页一份拆分后不覆盖源文件，且每份输出文件重新打开页数正确
  it('按每 5 页拆分 15 页文档生成 3 份独立 PDF 且每份均为 5 页', async () => {
    const engine = localEngine({ runtime: { prefer: 'wasm' }, signedDocumentPolicy: 'permit' });
    const splitDir = join(workDir, 'split-out');
    try {
      const doc = await engine.open({ kind: 'bytes', bytes: new Uint8Array(readFileSync(ARXIV_PDF)) }, { scope: ['*'] });
      const { pages, pageCount } = await doc.pages.list();
      expect(pageCount).toBe(15);

      const plan = planSplitByChunk(pageCount, 5);
      expect(plan.ok).toBe(true);
      if (!plan.ok) return;
      expect(plan.parts).toHaveLength(3);

      const outPaths: string[] = [];
      for (const part of plan.parts) {
        const partBytes = await doc.pages.extract(part.pages.map((p) => pages[p - 1]!.ref));
        const p = uniqueOutputPath(splitDir, `arxiv_拆分_${part.label}`, '.pdf');
        expect(atomicWriteFile(p, partBytes, { force: true }).ok).toBe(true);
        outPaths.push(p);
      }
      await doc.close();

      for (const p of outPaths) {
        const checkDoc = await engine.open({ kind: 'bytes', bytes: new Uint8Array(readFileSync(p)) }, { scope: ['*'] });
        expect((await checkDoc.pages.list()).pageCount).toBe(5);
        await checkDoc.close();
      }
    } finally {
      await engine.destroy();
    }
  }, 30_000);
});
