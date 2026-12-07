// 第 5 项：带打开密码的文件，用 EmbedPDF 加批注后两种方式保存，密码还在不在、批注还在不在。
// 附带：签过名的文件只加批注、增量保存后，原签名是否仍完整（设计 §6「增量保存不破坏签名」）。
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createEngine, openPdf, outDir, pdfcheck, SAMPLES } from './config.ts';

const NOTE = 'M0-ITEM5-NOTE';
const PASSWORD = 'user123';
// 样本由 leak-markers.pdf 加密而来，这 6 个标记本来就在里面；连同新加的 NOTE 都不该以明文出现。
const KAIJUAN = ['KAIJUAN-SECRET-TITLE', 'KAIJUAN-SECRET-AUTHOR', 'KAIJUAN-SECRET-NOTE', 'KAIJUAN-SECRET-BOOKMARK', 'KAIJUAN-SECRET-BODY', 'KAIJUAN-SECRET-LANG'];
const engine = await createEngine();
const dir = await outDir('password');

async function addNote(doc: any) {
  const { pages } = await doc.pages.list();
  await doc.page(pages[0].ref).annotations.create({
    subtype: 'free-text', box: { x: 72, y: 400, width: 260, height: 30 }, contents: NOTE, fontFamily: 'noto-sc', fontSize: 14,
  });
}

const results = [];
for (const name of ['encrypted-aes256', 'encrypted-aes128', 'encrypted-rc4']) {
  for (const mode of ['incremental', 'rewrite'] as const) {
    const doc = await openPdf(engine, join(SAMPLES, 'generated', `${name}.pdf`), PASSWORD);
    await addNote(doc);
    const file = join(dir, `${name}-${mode}.pdf`);
    await writeFile(file, await doc.download({ mode }));
    await doc.close();
    const enc = pdfcheck('enc', file, PASSWORD);
    // ⚠️ 别只看 enc：annotContents 读得出来不代表新对象加密了，MuPDF 会把长度不对的 AES 串当明文原样返回。
    const leaked = pdfcheck('leak', file, NOTE, ...KAIJUAN).found;
    results.push({ name, mode, leaked, ...enc,
      pass: enc.needsPassword && enc.authOk && Boolean(enc.encryption) && !enc.repaired
        && enc.annotContents.includes(NOTE) && leaked.length === 0 });
  }
}

// 先把上面 6 条落盘：下面的签名核对要是抛错，不能连累这些结果。
await writeFile(join(dir, 'result.json'), JSON.stringify({ results }, null, 2));

// 引擎默认 signedDocumentPolicy: 'protect'，签名若禁止加批注会抛 ProtectedDocument。
// 引擎操作和核对分开包：只有引擎这一步抛错才算「引擎拒绝加批注」，核对自己出错要照常抛出来。
const signedSrc = join(SAMPLES, 'generated', 'signed.pdf');
const signedFile = join(dir, 'signed-incremental.pdf');
let signature: any;
try {
  const signedDoc = await openPdf(engine, signedSrc);
  await addNote(signedDoc);
  await writeFile(signedFile, await signedDoc.download({ mode: 'incremental' }));
  await signedDoc.close();
} catch (e: any) {
  signature = { engineRefused: `${e.code ?? ''} ${e.message}` };
}
if (!signature) {
  const sig = pdfcheck('sig', signedFile).signatures[0];
  // 「增量段只动了批注相关对象」的规则和单测都在 pdfcheck.py 的 incrcheck 里。
  // ⚠️ docmdpOk / modification 只记录、不进判据：pyHanko 默认策略把加批注一律算 OTHER，docmdpOk 随之为 false。
  const incr = pdfcheck('incrcheck', signedSrc, signedFile);
  signature = { signatureMissing: !sig, ...sig, ...incr,
    pass: Boolean(sig) && incr.prefixUnchanged && sig.intact && sig.coverage === 'ENTIRE_REVISION' && incr.unexpected.length === 0 };
}
await engine.destroy();
await writeFile(join(dir, 'result.json'), JSON.stringify({ results, signature }, null, 2));
console.log(JSON.stringify({ results, signature }));
