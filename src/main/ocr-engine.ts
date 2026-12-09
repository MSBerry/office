// 完全离线 PaddleOCR 推理封装（设计 §7.5 + M0 第 7 项选定的 PP-OCRv6 small）。
// 模型从本地 vendor/ocr（开发态）或 resources/ocr（打包态）以 ArrayBuffer 载入，绝不发起任何网络请求；
// 识别出的文字内容绝不写入日志（设计 §8）。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PaddleOcrService } from 'ppu-paddle-ocr';
import type { OcrTextItem } from './ocr-text-layer.ts';

export interface OcrModelFiles {
  detection: string;
  recognition: string;
  dictionary: string;
}

const MODEL_FILES = {
  detection: 'PP-OCRv6_small_det.ort',
  recognition: 'PP-OCRv6_small_rec.ort',
  dictionary: 'ppocrv6_dict.txt',
} as const;

export function resolveOcrModelFiles(): OcrModelFiles {
  const dirs = [
    process.env.KAIJUAN_OCR_DIR,
    join(__dirname, '../../vendor/ocr'),
    join(process.cwd(), 'vendor/ocr'),
  ].filter((d): d is string => d !== undefined && d !== '');

  for (const dir of dirs) {
    const det = join(dir, MODEL_FILES.detection);
    const rec = join(dir, MODEL_FILES.recognition);
    const dict = join(dir, MODEL_FILES.dictionary);
    if (existsSync(det) && existsSync(rec) && existsSync(dict)) {
      return { detection: det, recognition: rec, dictionary: dict };
    }
  }
  throw new Error('未找到内置离线 OCR 模型（PP-OCRv6 small），请先运行 npm run ocr:fetch');
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/** 判断页面是否「已有足够文字」：去除空白后达到阈值即视为已有文字页（默认跳过 OCR）。 */
export function pageHasEmbeddedText(extractedText: string, minNonWhitespaceChars = 10): boolean {
  const compact = extractedText.replace(/\s+/g, '');
  return compact.length >= minNonWhitespaceChars;
}

export class OfflineOcrRunner {
  private service: PaddleOcrService | null = null;

  async init(): Promise<void> {
    if (this.service !== null) return;
    const paths = resolveOcrModelFiles();
    const detBuf = toArrayBuffer(readFileSync(paths.detection));
    const recBuf = toArrayBuffer(readFileSync(paths.recognition));
    const dictBuf = toArrayBuffer(readFileSync(paths.dictionary));

    const svc = new PaddleOcrService({
      model: {
        detection: detBuf,
        recognition: recBuf,
        charactersDictionary: dictBuf,
      },
    });
    await svc.initialize();
    this.service = svc;
  }

  async recognizePng(pngBytes: Uint8Array): Promise<OcrTextItem[]> {
    if (this.service === null) await this.init();
    const res = await this.service!.recognize(toArrayBuffer(pngBytes));
    const items: OcrTextItem[] = [];
    for (const line of res.lines ?? []) {
      for (const word of line) {
        const text = word.text?.trim() ?? '';
        if (text === '') continue;
        items.push({
          text,
          box: {
            x: word.box.x,
            y: word.box.y,
            width: word.box.width,
            height: word.box.height,
          },
        });
      }
    }
    return items;
  }

  async destroy(): Promise<void> {
    if (this.service !== null) {
      await this.service.destroy();
      this.service = null;
    }
  }
}
