// 第 4 项：cantoo/pdf-lib 加密后，标题、作者、批注、书签、正文里的标记还能不能以明文找到。
// 先确认源文件里 6 个标记都在：不在的话，「加密后找不到」什么也证明不了。
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PDFDocument } from '@cantoo/pdf-lib';
import { outDir, pdfcheck, SAMPLES } from './config.ts';

const SRC = join(SAMPLES, 'generated', 'leak-markers.pdf');
// LANG 在 Catalog 里：cantoo 不把 Catalog 放进对象流，那里的字符串最容易漏加密。
const MARKERS = ['KAIJUAN-SECRET-TITLE', 'KAIJUAN-SECRET-AUTHOR', 'KAIJUAN-SECRET-NOTE', 'KAIJUAN-SECRET-BOOKMARK', 'KAIJUAN-SECRET-BODY', 'KAIJUAN-SECRET-LANG'];
const USER = 'u-m0';

const before = pdfcheck('leak', SRC, ...MARKERS).found;
if (before.length !== MARKERS.length) {
  throw new Error(`源文件里只找到 ${before.join(', ')}：标记没写全，回 gen_generated.py 修`);
}

const src = await readFile(SRC);
const dir = await outDir('encrypt');
const results = [];
for (const algorithm of ['AES-256', 'AES-128'] as const) {
  for (const useObjectStreams of [true, false]) {
    const doc = await PDFDocument.load(src);
    doc.encrypt({ userPassword: USER, ownerPassword: 'o-m0', algorithm,
      permissions: { printing: 'highResolution', copying: false, modifying: false } });
    const file = join(dir, `cantoo-${algorithm}-${useObjectStreams ? 'objstm' : 'plain'}.pdf`);
    await writeFile(file, await doc.save({ useObjectStreams }));
    const leaked = pdfcheck('leak', file, ...MARKERS).found;
    const enc = pdfcheck('enc', file, USER);
    // 解密后标记还得都在：加密要是把标题、书签弄丢了，leak 为空什么也证明不了。
    const missingAfterDecrypt = pdfcheck('survive', file, USER, ...MARKERS).missing;
    results.push({ algorithm, useObjectStreams, leaked, missingAfterDecrypt, ...enc,
      pass: leaked.length === 0 && missingAfterDecrypt.length === 0
        && enc.needsPassword && enc.authOk && Boolean(enc.encryption) && !enc.repaired });
  }
}
await writeFile(join(dir, 'result.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results.map(({ annotContents, ...r }) => r)));
