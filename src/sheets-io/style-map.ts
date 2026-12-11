/**
 * S2 高保真样式映射：
 * - 从 .xlsx ZIP 内提取 xl/theme/theme1.xml 12 槽主题色，并按 OOXML HSL 亮度公式计算 tint；
 * - 全量 4 边 13 种边框线型与颜色双向映射（OOXML SideStyle <-> Univer BorderStyleTypes）；
 * - 文本旋转角度双向映射。
 */
import { unzipSync } from 'fflate';
import {
  colorToHex,
  makeBorder,
  makeSide,
  resolveIndexedColor,
  rgbColor,
  type Border,
  type Color,
  type Side,
  type SideStyle,
} from '@office-kit/xlsx/styles';
import type { UniverBorderData, UniverBorderSide, UniverTextRotation } from './types.ts';

/** Office 2013+ 默认 12 槽主题色顺序（Excel theme 索引 0..11：lt1, dk1, lt2, dk2, accent1..6, hlink, folHlink） */
export const DEFAULT_OFFICE_THEME_PALETTE: readonly string[] = [
  '#FFFFFF', // 0: lt1 (background 1)
  '#000000', // 1: dk1 (text 1)
  '#E7E6E6', // 2: lt2 (background 2)
  '#44546A', // 3: dk2 (text 2)
  '#4472C4', // 4: accent1
  '#ED7D31', // 5: accent2
  '#A5A5A5', // 6: accent3
  '#FFC000', // 7: accent4
  '#5B9BD5', // 8: accent5
  '#70AD47', // 9: accent6
  '#0563C1', // 10: hlink
  '#954F72', // 11: folHlink
];

const THEME_TAG_ORDER = [
  'lt1',
  'dk1',
  'lt2',
  'dk2',
  'accent1',
  'accent2',
  'accent3',
  'accent4',
  'accent5',
  'accent6',
  'hlink',
  'folHlink',
] as const;

export function normalizeHex6(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const clean = raw.replace(/^#/, '').trim();
  if (clean.length === 8 && /^[0-9a-fA-F]{8}$/.test(clean)) {
    return `#${clean.slice(2).toUpperCase()}`;
  }
  if (clean.length === 6 && /^[0-9a-fA-F]{6}$/.test(clean)) {
    return `#${clean.toUpperCase()}`;
  }
  return undefined;
}

/** 从 .xlsx 字节中解析 xl/theme/theme1.xml，返回 12 槽 #RRGGBB 主题色表。 */
export function extractThemePalette(xlsxBytes: Uint8Array): string[] {
  const palette = [...DEFAULT_OFFICE_THEME_PALETTE];
  try {
    const files = unzipSync(xlsxBytes, {
      filter: (f) => f.name.toLowerCase() === 'xl/theme/theme1.xml',
    });
    const entryKey = Object.keys(files).find((k) => k.toLowerCase() === 'xl/theme/theme1.xml');
    if (!entryKey) return palette;
    const xml = new TextDecoder('utf-8', { fatal: false }).decode(files[entryKey]);
    for (let idx = 0; idx < THEME_TAG_ORDER.length; idx++) {
      const tag = THEME_TAG_ORDER[idx]!;
      const re = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${tag}\\b[^>]*>([\\s\\S]*?)</(?:[a-zA-Z0-9_-]+:)?${tag}>`, 'i');
      const m = re.exec(xml);
      if (!m?.[1]) continue;
      const inner = m[1];
      const srgb = /srgbClr[^>]*\bval=["']([0-9a-fA-F]{6})["']/i.exec(inner);
      if (srgb?.[1]) {
        palette[idx] = `#${srgb[1].toUpperCase()}`;
        continue;
      }
      const sysClr = /sysClr[^>]*\blastClr=["']([0-9a-fA-F]{6})["']/i.exec(inner);
      if (sysClr?.[1]) {
        palette[idx] = `#${sysClr[1].toUpperCase()}`;
      }
    }
  } catch {
    // 主题解析失败时回退默认 Office 色板
  }
  return palette;
}

/** OOXML 标准 HSL 亮度 tint 调制（tint ∈ [-1, 1]：负值变暗，正值变亮）。 */
export function applyOoxmlTint(hex6: string, tint: number): string {
  const norm = normalizeHex6(hex6);
  if (!norm || !Number.isFinite(tint) || Math.abs(tint) < 1e-6) return norm ?? hex6;

  const r = parseInt(norm.slice(1, 3), 16) / 255;
  const g = parseInt(norm.slice(3, 5), 16) / 255;
  const b = parseInt(norm.slice(5, 7), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  let l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      case b:
        h = (r - g) / d + 4;
        break;
    }
    h /= 6;
  }

  const clampedTint = Math.max(-1, Math.min(1, tint));
  l = clampedTint < 0 ? l * (1 + clampedTint) : l * (1 - clampedTint) + clampedTint;
  l = Math.max(0, Math.min(1, l));

  let nr: number;
  let ng: number;
  let nb: number;
  if (s === 0) {
    nr = ng = nb = l;
  } else {
    const hue2rgb = (p: number, q: number, tInput: number): number => {
      let t = tInput;
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    nr = hue2rgb(p, q, h + 1 / 3);
    ng = hue2rgb(p, q, h);
    nb = hue2rgb(p, q, h - 1 / 3);
  }

  const toByte = (v: number): string => Math.round(v * 255).toString(16).padStart(2, '0').toUpperCase();
  return `#${toByte(nr)}${toByte(ng)}${toByte(nb)}`;
}

/** 解析 OOXML Color（依次处理 rgb → theme → indexed），并应用 tint。 */
export function resolveXlsxColor(
  color: Color | undefined,
  themePalette: readonly string[] = DEFAULT_OFFICE_THEME_PALETTE,
): string | undefined {
  if (!color) return undefined;
  let base: string | undefined;
  const direct = colorToHex(color);
  if (direct) {
    base = normalizeHex6(direct);
  } else if (color.theme !== undefined && color.theme >= 0 && color.theme < themePalette.length) {
    base = themePalette[color.theme];
  } else if (color.indexed !== undefined) {
    base = normalizeHex6(resolveIndexedColor(color.indexed));
  }
  if (!base) return undefined;
  if (color.tint !== undefined && Math.abs(color.tint) > 1e-6) {
    return applyOoxmlTint(base, color.tint);
  }
  return base;
}

const XLSX_TO_UNIVER_BORDER: Record<SideStyle, number> = {
  none: 0,
  thin: 1,
  hair: 2,
  dotted: 3,
  dashed: 4,
  dashDot: 5,
  dashDotDot: 6,
  double: 7,
  medium: 8,
  mediumDashed: 9,
  mediumDashDot: 10,
  mediumDashDotDot: 11,
  slantDashDot: 12,
  thick: 13,
};

const UNIVER_TO_XLSX_BORDER: Record<number, SideStyle> = {
  0: 'none',
  1: 'thin',
  2: 'hair',
  3: 'dotted',
  4: 'dashed',
  5: 'dashDot',
  6: 'dashDotDot',
  7: 'double',
  8: 'medium',
  9: 'mediumDashed',
  10: 'mediumDashDot',
  11: 'mediumDashDotDot',
  12: 'slantDashDot',
  13: 'thick',
};

function mapSideToUniver(side: Side | undefined, themePalette: readonly string[]): UniverBorderSide | undefined {
  if (!side?.style || side.style === 'none') return undefined;
  const s = XLSX_TO_UNIVER_BORDER[side.style];
  if (!s) return undefined;
  const hex = resolveXlsxColor(side.color, themePalette) ?? '#000000';
  return { s, cl: { rgb: hex } };
}

function mapSideToXlsx(side: UniverBorderSide | null | undefined): Side | undefined {
  if (!side || !side.s) return undefined;
  const style = UNIVER_TO_XLSX_BORDER[side.s];
  if (!style || style === 'none') return undefined;
  const hex = normalizeHex6(side.cl?.rgb);
  return makeSide({
    style,
    ...(hex ? { color: rgbColor(hex.slice(1)) } : { color: rgbColor('000000') }),
  });
}

export function xlsxBorderToUniver(
  border: Border | undefined,
  themePalette: readonly string[],
): UniverBorderData | undefined {
  if (!border) return undefined;
  const t = mapSideToUniver(border.top, themePalette);
  const b = mapSideToUniver(border.bottom, themePalette);
  const l = mapSideToUniver(border.left, themePalette);
  const r = mapSideToUniver(border.right, themePalette);
  if (!t && !b && !l && !r) return undefined;
  const bd: UniverBorderData = {};
  if (t) bd.t = t;
  if (b) bd.b = b;
  if (l) bd.l = l;
  if (r) bd.r = r;
  return bd;
}

export function univerBorderToXlsx(bd: UniverBorderData | null | undefined): Border | undefined {
  if (!bd) return undefined;
  const top = mapSideToXlsx(bd.t);
  const bottom = mapSideToXlsx(bd.b);
  const left = mapSideToXlsx(bd.l);
  const right = mapSideToXlsx(bd.r);
  if (!top && !bottom && !left && !right) return undefined;
  return makeBorder({
    ...(top ? { top } : {}),
    ...(bottom ? { bottom } : {}),
    ...(left ? { left } : {}),
    ...(right ? { right } : {}),
  });
}

/** OOXML textRotation (0..90 逆时针, 91..180 顺时针, 255 竖排) -> Univer tr */
export function xlsxTextRotationToUniver(rot: number | undefined): UniverTextRotation | undefined {
  if (rot === undefined || rot === 0) return undefined;
  if (rot === 255) return { a: 0, v: 1 };
  if (rot > 0 && rot <= 90) return { a: rot, v: 0 };
  if (rot > 90 && rot <= 180) return { a: -(rot - 90), v: 0 };
  return undefined;
}

export function univerTextRotationToXlsx(tr: UniverTextRotation | null | undefined): number | undefined {
  if (!tr) return undefined;
  if (tr.v === 1) return 255;
  if (tr.a > 0 && tr.a <= 90) return Math.round(tr.a);
  if (tr.a < 0 && tr.a >= -90) return Math.round(90 + Math.abs(tr.a));
  return undefined;
}
