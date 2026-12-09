// 拉取并校验 PP-OCRv6 small（V6_SMALL_MODEL）离线模型到 vendor/ocr/（Apache-2.0，31.3 MB，词表 18,709 字）。
// 优先复用本机 ~/.cache/ppu-paddle-ocr 已有缓存，缺失时从 HuggingFace 官方地址下载并逐一核对 SHA256。
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface OcrModelAsset {
  filename: string;
  url: string;
  sha256: string;
}

export const OCR_MODEL_ASSETS: readonly OcrModelAsset[] = [
  {
    filename: 'PP-OCRv6_small_det.ort',
    url: 'https://huggingface.co/snowfluke/ppu-paddle-ocr-models/resolve/main/detection/ort/PP-OCRv6_small_det.ort',
    sha256: 'C21BE8D8268F0F45E2693B1D52432A290A56D008F6C1FF28B4BAA7C35BAB250E',
  },
  {
    filename: 'PP-OCRv6_small_rec.ort',
    url: 'https://huggingface.co/snowfluke/ppu-paddle-ocr-models/resolve/main/recognition/ort/PP-OCRv6_small_rec.ort',
    sha256: '40BCCD9FA3AE2D14D724BF9D020C8F0EDFC801489477B92F7449162A538366DF',
  },
  {
    filename: 'ppocrv6_dict.txt',
    url: 'https://huggingface.co/snowfluke/ppu-paddle-ocr-models/resolve/main/recognition/ppocrv6_dict.txt',
    sha256: '41557512862DFE31970CF22407742B629725461DD84C0D8771BDE9C87C2202C8',
  },
];

const OUT_DIR = join(import.meta.dirname, '../../vendor/ocr');
const LOCAL_CACHE = join(homedir(), '.cache', 'ppu-paddle-ocr');

function sha256Of(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex').toUpperCase();
}

function findInLocalCache(filename: string): string | undefined {
  if (!existsSync(LOCAL_CACHE)) return undefined;
  for (const entry of readdirSync(LOCAL_CACHE, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      const candidate = join(LOCAL_CACHE, entry.name, filename);
      if (existsSync(candidate)) return candidate;
    } else if (entry.name === filename) {
      return join(LOCAL_CACHE, entry.name);
    }
  }
  return undefined;
}

async function main(): Promise<void> {
  mkdirSync(OUT_DIR, { recursive: true });
  const force = process.argv.includes('--force');

  for (const asset of OCR_MODEL_ASSETS) {
    const target = join(OUT_DIR, asset.filename);
    if (!force && existsSync(target)) {
      const hash = sha256Of(readFileSync(target));
      if (hash === asset.sha256) {
        console.log(`OCR 模型已就绪：${asset.filename}`);
        continue;
      }
    }

    const cached = findInLocalCache(asset.filename);
    if (cached !== undefined) {
      const buf = readFileSync(cached);
      if (sha256Of(buf) === asset.sha256) {
        copyFileSync(cached, target);
        console.log(`已从本机缓存复制并校验：${asset.filename}（${buf.byteLength} 字节）`);
        continue;
      }
    }

    console.log(`正在下载 ${asset.filename}…`);
    const resp = await fetch(asset.url, { headers: { 'User-Agent': 'kaijuan-office' } });
    if (!resp.ok) throw new Error(`下载 ${asset.filename} 失败：HTTP ${resp.status}`);
    const buf = Buffer.from(await resp.arrayBuffer());
    const digest = sha256Of(buf);
    if (digest !== asset.sha256) {
      throw new Error(`${asset.filename} SHA256 不匹配：预期 ${asset.sha256}，实际 ${digest}`);
    }
    writeFileSync(target, buf);
    console.log(`已下载并校验：${asset.filename}（${buf.byteLength} 字节）`);
  }
}

void main();
