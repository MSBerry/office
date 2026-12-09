// 拉取并校验 Windows x64 qpdf 12.4.3 运行库到 vendor/qpdf/（Apache-2.0，供 M4 加密与去密码使用）。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const QPDF_VERSION = '12.4.3';
export const QPDF_URL = `https://github.com/qpdf/qpdf/releases/download/v${QPDF_VERSION}/qpdf-${QPDF_VERSION}-msvc64.zip`;
export const QPDF_SHA256 = 'CA71E0CF021BA87613D791AC4C5CE735C10B6E21AEE3ED1DAE40A87F48CB7E30';

const OUT_DIR = join(import.meta.dirname, '../../vendor/qpdf');

async function main(): Promise<void> {
  const targetExe = join(OUT_DIR, 'qpdf.exe');
  if (existsSync(targetExe) && !process.argv.includes('--force')) {
    console.log(`qpdf ${QPDF_VERSION} 已就绪：${targetExe}`);
    return;
  }

  const work = mkdtempSync(join(tmpdir(), 'kaijuan-qpdf-'));
  try {
    const cached = join(tmpdir(), `qpdf-${QPDF_VERSION}-msvc64.zip`);
    let buf: Buffer;
    if (existsSync(cached)) {
      buf = readFileSync(cached);
    } else {
      console.log(`正在下载 qpdf ${QPDF_VERSION}…`);
      const resp = await fetch(QPDF_URL, { headers: { 'User-Agent': 'kaijuan-office' } });
      if (!resp.ok) throw new Error(`下载 qpdf 失败：HTTP ${resp.status}`);
      buf = Buffer.from(await resp.arrayBuffer());
      writeFileSync(cached, buf);
    }

    const digest = createHash('sha256').update(buf).digest('hex').toUpperCase();
    if (digest !== QPDF_SHA256) {
      throw new Error(`qpdf SHA256 不匹配：预期 ${QPDF_SHA256}，实际 ${digest}`);
    }

    const extractDir = join(work, 'extract');
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        `Expand-Archive -Path '${cached.replace(/'/g, "''")}' -DestinationPath '${extractDir.replace(/'/g, "''")}' -Force`,
      ],
      { stdio: 'inherit' },
    );

    const binDir = join(extractDir, `qpdf-${QPDF_VERSION}-msvc64`, 'bin');
    mkdirSync(OUT_DIR, { recursive: true });
    let count = 0;
    for (const file of readdirSync(binDir)) {
      if (file === 'qpdf.exe' || file.toLowerCase().endsWith('.dll')) {
        copyFileSync(join(binDir, file), join(OUT_DIR, file));
        count++;
      }
    }
    console.log(`qpdf ${QPDF_VERSION} 已安装到 ${OUT_DIR}（共 ${count} 个运行文件）`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

void main();
