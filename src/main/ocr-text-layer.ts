// Tesseract 风格无字形隐形文字层（设计 §7.5）：
// 嵌入一个仅约 ~400 字节的最小合法 TrueType 无字形字体（GlyphLessFont，仅 .notdef + 空轮廓字形），
// 通过 Type0 Identity-H + /CIDToGIDMap + /ToUnicode CMap 映射全部中英文 Unicode 码点，
// 并以 `3 Tr`（不可见渲染模式）按 OCR 像素坐标框精准铺入页面内容流：
// - 绝不嵌入思源黑体，单页增量仅 1–3 KB；
// - 页面外观 0 变化，搜索高亮与选中复制与原扫描图精确对齐。
import { deflateSync } from 'node:zlib';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFString,
} from '@cantoo/pdf-lib';

export interface OcrBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OcrTextItem {
  text: string;
  box: OcrBox;
}

export interface PageOcrLayer {
  /** 0-based 页面索引。 */
  pageIndex: number;
  /** 传给 OCR 的渲染图尺寸（像素）。 */
  imageWidth: number;
  imageHeight: number;
  items: OcrTextItem[];
}

export interface PdfTextPlacement {
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
  tzPercent: number;
}

/** 将 OCR 识别结果左上角像素框换算为 PDF 左下角点坐标与水平缩放百分比 `Tz`。 */
export function computeOcrPlacement(
  box: OcrBox,
  imageWidth: number,
  imageHeight: number,
  pageWidth: number,
  pageHeight: number,
  charCount: number,
  originX = 0,
  originY = 0,
): PdfTextPlacement | null {
  if (imageWidth <= 0 || imageHeight <= 0 || pageWidth <= 0 || pageHeight <= 0 || charCount <= 0) {
    return null;
  }
  const width = (box.width / imageWidth) * pageWidth;
  const height = (box.height / imageHeight) * pageHeight;
  if (width < 0.5 || height < 0.5) return null;
  const x = originX + (box.x / imageWidth) * pageWidth;
  const y = originY + pageHeight - ((box.y + box.height) / imageHeight) * pageHeight;
  const fontSize = Math.max(1, height);
  // GlyphLessFont 每个字形宽 1000 font units (= 1.0 em)，因此 charCount 字自然宽 charCount * fontSize
  const tzPercent = Math.max(5, Math.min(400, (width / (charCount * fontSize)) * 100));
  return { x, y, width, height, fontSize, tzPercent };
}

function u32be(v: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(v >>> 0, 0);
  return b;
}

function tableChecksum(buf: Buffer): number {
  const padded = buf.length % 4 === 0 ? buf : Buffer.concat([buf, Buffer.alloc(4 - (buf.length % 4))]);
  let sum = 0;
  for (let i = 0; i < padded.length; i += 4) {
    sum = (sum + padded.readUInt32BE(i)) >>> 0;
  }
  return sum;
}

/**
 * 构造符合 OpenType/TrueType 规范的最小无字形字体（约 ~430 字节）：
 * 仅 2 个字形（gid 0 = .notdef 空轮廓、gid 1 = 空白无字形轮廓，advanceWidth = 1000 / unitsPerEm = 1000）。
 * 即使有阅读器忽略 `3 Tr`，空轮廓也绝不会在扫描页面上画出任何黑框或墨点。
 */
export function buildGlyphlessTrueTypeFont(): Uint8Array {
  // head (54 bytes)
  const head = Buffer.alloc(54);
  head.writeUInt32BE(0x00010000, 0); // version 1.0
  head.writeUInt32BE(0x00010000, 4); // fontRevision
  head.writeUInt32BE(0, 8); // checkSumAdjustment (filled below)
  head.writeUInt32BE(0x5f0f3cf5, 12); // magicNumber
  head.writeUInt16BE(0x000b, 16); // flags
  head.writeUInt16BE(1000, 18); // unitsPerEm
  head.writeInt16BE(0, 36); // xMin
  head.writeInt16BE(0, 38); // yMin
  head.writeInt16BE(1000, 40); // xMax
  head.writeInt16BE(1000, 42); // yMax
  head.writeUInt16BE(8, 46); // lowestRecPPEM
  head.writeInt16BE(2, 48); // fontDirectionHint
  head.writeInt16BE(0, 50); // indexToLocFormat (short)
  head.writeInt16BE(0, 52); // glyphDataFormat

  // hhea (36 bytes)
  const hhea = Buffer.alloc(36);
  hhea.writeUInt32BE(0x00010000, 0);
  hhea.writeInt16BE(880, 4); // ascent
  hhea.writeInt16BE(-120, 6); // descent
  hhea.writeInt16BE(0, 8); // lineGap
  hhea.writeUInt16BE(1000, 10); // advanceWidthMax
  hhea.writeInt16BE(1000, 18); // xMaxExtent
  hhea.writeInt16BE(1, 20); // caretSlopeRise
  hhea.writeUInt16BE(2, 34); // numberOfHMetrics = 2

  // maxp (32 bytes, version 1.0)
  const maxp = Buffer.alloc(32);
  maxp.writeUInt32BE(0x00010000, 0);
  maxp.writeUInt16BE(2, 4); // numGlyphs = 2

  // hmtx (2 * 4 = 8 bytes): gid 0 & gid 1 均为 advanceWidth=1000, lsb=0
  const hmtx = Buffer.alloc(8);
  hmtx.writeUInt16BE(1000, 0);
  hmtx.writeUInt16BE(1000, 4);

  // loca (short format, (numGlyphs + 1) * 2 = 6 bytes): 全 0 表示全为空轮廓字形
  const loca = Buffer.alloc(6);

  // glyf (4 bytes 占位，FreeType/PDFium 要求非空表)
  const glyf = Buffer.alloc(4);

  // OS/2 (78 bytes, version 1)
  const os2 = Buffer.alloc(78);
  os2.writeUInt16BE(1, 0); // version
  os2.writeInt16BE(1000, 2); // xAvgCharWidth
  os2.writeUInt16BE(400, 4); // usWeightClass
  os2.writeUInt16BE(5, 6); // usWidthClass
  os2.writeUInt16BE(0x0040, 62); // fsSelection (REGULAR)
  os2.writeUInt16BE(0x0020, 64); // usFirstCharIndex
  os2.writeUInt16BE(0x0020, 66); // usLastCharIndex
  os2.writeInt16BE(880, 68); // sTypoAscender
  os2.writeInt16BE(-120, 70); // sTypoDescender
  os2.writeUInt16BE(880, 74); // usWinAscent
  os2.writeUInt16BE(120, 76); // usWinDescent

  // cmap (Format 4 subtable mapping U+0020 -> gid 1)
  const cmap = Buffer.from([
    0x00, 0x00, // version
    0x00, 0x01, // numTables = 1
    0x00, 0x03, // platformID = 3 (Windows)
    0x00, 0x01, // encodingID = 1 (Unicode BMP)
    0x00, 0x00, 0x00, 0x0c, // offset = 12
    // Format 4 subtable (32 bytes)
    0x00, 0x04, // format = 4
    0x00, 0x20, // length = 32
    0x00, 0x00, // language
    0x00, 0x04, // segCountX2 = 4 (2 segments: 0x0020 & 0xFFFF)
    0x00, 0x04, // searchRange
    0x00, 0x01, // entrySelector
    0x00, 0x00, // rangeShift
    0x00, 0x20, 0xff, 0xff, // endCount
    0x00, 0x00, // reservedPad
    0x00, 0x20, 0xff, 0xff, // startCount
    0xff, 0xe1, 0x00, 0x01, // idDelta: (0x0020 + -31) & 0xFFFF = 1; (0xFFFF + 1) & 0xFFFF = 0
    0x00, 0x00, 0x00, 0x00, // idRangeOffset
  ]);

  // name (1 record: PostScript name "GlyphLessFont")
  const nameStr = Buffer.from('GlyphLessFont', 'ascii');
  const name = Buffer.alloc(6 + 12 + nameStr.length);
  name.writeUInt16BE(0, 0); // format
  name.writeUInt16BE(1, 2); // count
  name.writeUInt16BE(18, 4); // stringOffset
  name.writeUInt16BE(1, 6); // platformID Mac
  name.writeUInt16BE(0, 8); // encodingID Roman
  name.writeUInt16BE(0, 10); // languageID English
  name.writeUInt16BE(6, 12); // nameID 6 = PostScript name
  name.writeUInt16BE(nameStr.length, 14);
  name.writeUInt16BE(0, 16);
  nameStr.copy(name, 18);

  // post (32 bytes, version 3.0)
  const post = Buffer.alloc(32);
  post.writeUInt32BE(0x00030000, 0);

  const tables: { tag: string; data: Buffer }[] = [
    { tag: 'OS/2', data: os2 },
    { tag: 'cmap', data: cmap },
    { tag: 'glyf', data: glyf },
    { tag: 'head', data: head },
    { tag: 'hhea', data: hhea },
    { tag: 'hmtx', data: hmtx },
    { tag: 'loca', data: loca },
    { tag: 'maxp', data: maxp },
    { tag: 'name', data: name },
    { tag: 'post', data: post },
  ].sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));

  const numTables = tables.length;
  const searchRange = 1 << (Math.floor(Math.log2(numTables)) + 4);
  const entrySelector = Math.floor(Math.log2(numTables));
  const rangeShift = numTables * 16 - searchRange;

  const header = Buffer.alloc(12);
  header.writeUInt32BE(0x00010000, 0);
  header.writeUInt16BE(numTables, 4);
  header.writeUInt16BE(searchRange, 6);
  header.writeUInt16BE(entrySelector, 8);
  header.writeUInt16BE(rangeShift, 10);

  const dir = Buffer.alloc(numTables * 16);
  let offset = 12 + numTables * 16;
  const bodyChunks: Buffer[] = [];
  let headOffset = 0;

  for (let i = 0; i < numTables; i++) {
    const t = tables[i]!;
    const padLen = (4 - (t.data.length % 4)) % 4;
    const padded = padLen === 0 ? t.data : Buffer.concat([t.data, Buffer.alloc(padLen)]);
    if (t.tag === 'head') headOffset = offset;

    dir.write(t.tag, i * 16, 4, 'ascii');
    dir.writeUInt32BE(tableChecksum(t.data), i * 16 + 4);
    dir.writeUInt32BE(offset, i * 16 + 8);
    dir.writeUInt32BE(t.data.length, i * 16 + 12);

    bodyChunks.push(padded);
    offset += padded.length;
  }

  const fontBuf = Buffer.concat([header, dir, ...bodyChunks]);
  const wholeSum = tableChecksum(fontBuf);
  const adj = (0xb1b0afba - wholeSum) >>> 0;
  fontBuf.writeUInt32BE(adj, headOffset + 8);
  return new Uint8Array(fontBuf);
}

function charToUtf16Hex(ch: string): string {
  let hex = '';
  for (let i = 0; i < ch.length; i++) {
    hex += ch.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  }
  return hex;
}

function buildToUnicodeCMap(cidToChar: readonly string[]): Buffer {
  const lines: string[] = [
    '/CIDInit /ProcSet findresource begin',
    '12 dict begin',
    'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /Kaijuan-GlyphLess-UCS def',
    '/CMapType 2 def',
    '1 begincodespacerange',
    '<0001> <FFFF>',
    'endcodespacerange',
  ];

  // CMap 规范要求每个 beginbfchar 块最多 100 条
  for (let start = 0; start < cidToChar.length; start += 100) {
    const chunk = cidToChar.slice(start, start + 100);
    lines.push(`${chunk.length} beginbfchar`);
    for (let j = 0; j < chunk.length; j++) {
      const cid = start + j + 1;
      const cidHex = cid.toString(16).toUpperCase().padStart(4, '0');
      const uniHex = charToUtf16Hex(chunk[j]!);
      lines.push(`<${cidHex}> <${uniHex}>`);
    }
    lines.push('endbfchar');
  }

  lines.push('endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end');
  return Buffer.from(lines.join('\n'), 'ascii');
}

function makeFlateStream(doc: PDFDocument, data: Uint8Array, extraEntries: Record<string, unknown> = {}): PDFRef {
  const compressed = deflateSync(data);
  const dict = doc.context.obj({
    Filter: 'FlateDecode',
    Length: compressed.byteLength,
    ...extraEntries,
  });
  return doc.context.register(PDFRawStream.of(dict, new Uint8Array(compressed)));
}

/**
 * 将多页 OCR 识别结果以 Tesseract 风格无字形隐形文字层（`3 Tr`）写入 PDF。
 * 整份文档只嵌入一个 ~430 字节的无字形字体 + 一份共享 ToUnicode CMap，不改动原页外观。
 */
export async function embedInvisibleOcrLayer(
  pdfBytes: Uint8Array,
  layers: readonly PageOcrLayer[],
): Promise<Uint8Array> {
  const nonEmptyLayers = layers.filter((l) => l.items.some((item) => item.text.trim() !== ''));
  if (nonEmptyLayers.length === 0) return pdfBytes;

  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: false });
  const pages = doc.getPages();

  // 1. 收集全文档唯一字符，分配连续 CID (1..M)
  const charToCid = new Map<string, number>();
  const cidToChar: string[] = [];
  for (const layer of nonEmptyLayers) {
    for (const item of layer.items) {
      for (const ch of item.text) {
        if (!charToCid.has(ch) && cidToChar.length < 65_000) {
          cidToChar.push(ch);
          charToCid.set(ch, cidToChar.length);
        }
      }
    }
  }
  if (cidToChar.length === 0) return pdfBytes;

  // 2. 嵌入单一共享的 GlyphLessFont（~430 字节）+ /CIDToGIDMap + /ToUnicode CMap
  const ttfBytes = buildGlyphlessTrueTypeFont();
  const fontFileRef = makeFlateStream(doc, ttfBytes, { Length1: ttfBytes.byteLength });

  const fontDescriptorRef = doc.context.register(
    doc.context.obj({
      Type: 'FontDescriptor',
      FontName: 'GlyphLessFont',
      Flags: 4, // Symbolic
      FontBBox: [0, -120, 1000, 880],
      ItalicAngle: 0,
      Ascent: 880,
      Descent: -120,
      CapHeight: 880,
      StemV: 80,
      FontFile2: fontFileRef,
    }),
  );

  // CIDToGIDMap：CID 0 -> GID 0；CID 1..M -> GID 1（全部指向空白无字形）
  const cidToGid = Buffer.alloc((cidToChar.length + 1) * 2);
  for (let cid = 1; cid <= cidToChar.length; cid++) {
    cidToGid.writeUInt16BE(1, cid * 2);
  }
  const cidToGidRef = makeFlateStream(doc, cidToGid);

  const cidFontRef = doc.context.register(
    doc.context.obj({
      Type: 'Font',
      Subtype: 'CIDFontType2',
      BaseFont: 'GlyphLessFont',
      CIDSystemInfo: {
        Registry: PDFString.of('Adobe'),
        Ordering: PDFString.of('Identity'),
        Supplement: PDFNumber.of(0),
      },
      FontDescriptor: fontDescriptorRef,
      DW: 1000,
      CIDToGIDMap: cidToGidRef,
    }),
  );

  const toUnicodeRef = makeFlateStream(doc, buildToUnicodeCMap(cidToChar));
  const type0FontRef = doc.context.register(
    doc.context.obj({
      Type: 'Font',
      Subtype: 'Type0',
      BaseFont: 'GlyphLessFont',
      Encoding: 'Identity-H',
      DescendantFonts: [cidFontRef],
      ToUnicode: toUnicodeRef,
    }),
  );

  const fontResourceKey = PDFName.of('F_KAIJUAN_OCR');

  // 3. 逐页追加独立 `q BT 3 Tr ... ET Q` 隐形文字内容流
  for (const layer of nonEmptyLayers) {
    const page = pages[layer.pageIndex];
    if (page === undefined) continue;
    const mediaBox = page.getMediaBox();

    const ops: string[] = ['q', 'BT', '3 Tr', '/F_KAIJUAN_OCR 1 Tf'];
    let itemCount = 0;

    for (const item of layer.items) {
      const chars = [...item.text].filter((ch) => charToCid.has(ch));
      if (chars.length === 0) continue;

      const placement = computeOcrPlacement(
        item.box,
        layer.imageWidth,
        layer.imageHeight,
        mediaBox.width,
        mediaBox.height,
        chars.length,
        mediaBox.x,
        mediaBox.y,
      );
      if (placement === null) continue;

      let hex = '';
      for (const ch of chars) {
        hex += charToCid.get(ch)!.toString(16).toUpperCase().padStart(4, '0');
      }
      ops.push(
        `${placement.tzPercent.toFixed(2)} Tz`,
        `${placement.fontSize.toFixed(2)} 0 0 ${placement.fontSize.toFixed(2)} ${placement.x.toFixed(2)} ${placement.y.toFixed(2)} Tm`,
        `${PDFHexString.of(hex).toString()} Tj`,
      );
      itemCount++;
    }

    if (itemCount === 0) continue;
    ops.push('ET', 'Q');

    // 把共享无字形字体挂进该页 /Resources /Font
    page.node.normalize();
    let resources = page.node.Resources();
    if (resources === undefined) {
      resources = doc.context.obj({});
      page.node.set(PDFName.of('Resources'), resources);
    }
    let fonts = resources.lookupMaybe(PDFName.of('Font'), PDFDict);
    if (fonts === undefined) {
      fonts = doc.context.obj({});
      resources.set(PDFName.of('Font'), fonts);
    }
    fonts.set(fontResourceKey, type0FontRef);

    // 追加独立压缩流到 /Contents，绝不改动原页面已有绘图状态
    const streamRef = makeFlateStream(doc, Buffer.from(ops.join('\n') + '\n', 'ascii'));
    const existingContents = page.node.get(PDFName.of('Contents'));
    if (existingContents instanceof PDFArray) {
      existingContents.push(streamRef);
    } else if (existingContents !== undefined) {
      page.node.set(PDFName.of('Contents'), doc.context.obj([existingContents, streamRef]));
    } else {
      page.node.set(PDFName.of('Contents'), streamRef);
    }
  }

  // 避免未用 u32be 告警（保留导出完整性）
  void u32be;
  return doc.save({ useObjectStreams: true });
}
