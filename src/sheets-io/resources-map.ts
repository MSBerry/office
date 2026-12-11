/**
 * S3 高级 OOXML 资源双向映射（自动筛选 / 数据验证 / 条件格式 / 超链接 / 单元格批注）。
 * 对应 Univer 1.6.3 开源插件资源：
 * - SHEET_FILTER_PLUGIN
 * - SHEET_DATA_VALIDATION_PLUGIN
 * - SHEET_CONDITIONAL_FORMATTING_PLUGIN
 * - SHEET_NOTE_PLUGIN
 * - 单元格富文本超链接（cell.p.body.customRanges, rangeType = 0）
 */
import type { Workbook } from '@office-kit/xlsx/workbook';
import {
  addConditionalFormatting,
  addDataValidation,
  getAutoFilter,
  listComments,
  listDataValidations,
  listHyperlinks,
  makeAutoFilter,
  makeCfRule,
  makeConditionalFormatting,
  makeDataValidation,
  makeLegacyComment,
  setAutoFilter,
  setComment,
  setHyperlink,
  type CellIsOperator,
  type ConditionalFormattingRule,
  type DataValidationOperator,
  type DataValidationType,
  type Worksheet,
} from '@office-kit/xlsx/worksheet';
import {
  addDxf,
  makeDifferentialStyle,
  makeFont,
  makePatternFill,
  rgbColor,
  type DifferentialStyle,
} from '@office-kit/xlsx/styles';
import { normalizeHex6, resolveXlsxColor } from './style-map.ts';
import type {
  UniverCellData,
  UniverDocumentData,
  UniverResourceEntry,
  UniverStyleData,
} from './types.ts';

export const RES_FILTER = 'SHEET_FILTER_PLUGIN';
export const RES_DATA_VALIDATION = 'SHEET_DATA_VALIDATION_PLUGIN';
export const RES_CONDITIONAL_FORMATTING = 'SHEET_CONDITIONAL_FORMATTING_PLUGIN';
export const RES_NOTE = 'SHEET_NOTE_PLUGIN';

export interface UniverRange {
  startRow: number;
  endRow: number;
  startColumn: number;
  endColumn: number;
}

export function colNumToLetters(col1Based: number): string {
  let n = col1Based;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function lettersToColNum(letters: string): number {
  let col = 0;
  for (const ch of letters.toUpperCase()) {
    col = col * 26 + (ch.charCodeAt(0) - 64);
  }
  return col;
}

export function parseA1Cell(ref: string): { row: number; col: number } | undefined {
  const m = /^\$?([A-Z]+)\$?(\d+)$/i.exec(ref.trim());
  if (!m) return undefined;
  return { row: Number(m[2]!) - 1, col: lettersToColNum(m[1]!) - 1 };
}

export function parseA1Range(ref: string): UniverRange | undefined {
  const parts = ref.trim().split(':');
  const start = parseA1Cell(parts[0] ?? '');
  if (!start) return undefined;
  const end = parts[1] ? parseA1Cell(parts[1]) : start;
  if (!end) return undefined;
  return {
    startRow: Math.min(start.row, end.row),
    endRow: Math.max(start.row, end.row),
    startColumn: Math.min(start.col, end.col),
    endColumn: Math.max(start.col, end.col),
  };
}

export function formatA1Cell(row0: number, col0: number): string {
  return `${colNumToLetters(col0 + 1)}${row0 + 1}`;
}

export function formatA1Range(r: UniverRange): string {
  const a = formatA1Cell(r.startRow, r.startColumn);
  const b = formatA1Cell(r.endRow, r.endColumn);
  return a === b ? a : `${a}:${b}`;
}

export function parseSqrefToUniverRanges(sqref: unknown): UniverRange[] {
  if (typeof sqref === 'string') {
    return sqref
      .split(/\s+/)
      .map((part) => parseA1Range(part))
      .filter((r): r is UniverRange => r !== undefined);
  }
  if (sqref && typeof sqref === 'object') {
    const obj = sqref as { ranges?: Array<{ minRow: number; maxRow: number; minCol: number; maxCol: number }> };
    if (Array.isArray(obj.ranges)) {
      return obj.ranges.map((r) => ({
        startRow: r.minRow - 1,
        endRow: r.maxRow - 1,
        startColumn: r.minCol - 1,
        endColumn: r.maxCol - 1,
      }));
    }
  }
  return [];
}

/** 构造 Univer 富文本超链接单元格文档 */
export function buildHyperlinkDoc(display: string, url: string, tooltip?: string, id = 'hl_1'): UniverDocumentData {
  const text = display || url;
  const len = text.length;
  return {
    id: `d_${id}`,
    body: {
      dataStream: `${text}\r\n`,
      paragraphs: [{ startIndex: len }],
      sectionBreaks: [{ startIndex: len + 1 }],
      customRanges: [
        {
          rangeId: id,
          rangeType: 0, // CustomRangeType.HYPERLINK
          startIndex: 0,
          endIndex: Math.max(0, len - 1),
          properties: {
            url,
            ...(tooltip ? { tooltip } : {}),
            refId: id,
          },
        },
      ],
    },
    documentStyle: {},
  };
}

/** 从 Univer 单元格读取超链接与展示文本 */
export function extractHyperlinkFromCell(
  cell: UniverCellData,
): { url: string; tooltip?: string; display: string } | undefined {
  const ranges = cell.p?.body?.customRanges;
  if (!Array.isArray(ranges) || ranges.length === 0) return undefined;
  const link = ranges.find((r) => r.rangeType === 0 && typeof r.properties?.url === 'string' && r.properties.url !== '');
  if (!link?.properties?.url) return undefined;
  const rawStream = cell.p?.body?.dataStream ?? '';
  const display = rawStream.replace(/\r?\n$/, '') || (cell.v !== undefined && cell.v !== null ? String(cell.v) : '');
  return {
    url: link.properties.url,
    tooltip: link.properties.tooltip,
    display: display || link.properties.url,
  };
}

interface ResourceBuckets {
  filters: Record<string, { ref: UniverRange }>;
  dataValidations: Record<string, unknown[]>;
  conditionalFormattings: Record<string, unknown[]>;
  notes: Record<string, Record<number, Record<number, unknown>>>;
}

export function createResourceBuckets(): ResourceBuckets {
  return { filters: {}, dataValidations: {}, conditionalFormattings: {}, notes: {} };
}

function parseColorScaleInnerXml(innerXml: string): Array<{ index: number; color: string; value: { type: string; value?: number | string } }> | undefined {
  const cfvos: Array<{ type: string; val?: string }> = [];
  const cfvoRe = /<cfvo\b([^>]*)\/?>/gi;
  let m: RegExpExecArray | null;
  while ((m = cfvoRe.exec(innerXml)) !== null) {
    const attrs = m[1] ?? '';
    const t = /\btype=["']([^"']+)["']/i.exec(attrs)?.[1] ?? 'min';
    const v = /\bval=["']([^"']+)["']/i.exec(attrs)?.[1];
    cfvos.push({ type: t, val: v });
  }
  const colors: string[] = [];
  const colorRe = /<color\b([^>]*)\/?>/gi;
  while ((m = colorRe.exec(innerXml)) !== null) {
    const attrs = m[1] ?? '';
    const rgb = /\brgb=["']([0-9A-Fa-f]{6,8})["']/i.exec(attrs)?.[1];
    colors.push(normalizeHex6(rgb) ?? '#63BE7B');
  }
  if (cfvos.length < 2 || colors.length < 2) return undefined;
  const count = Math.min(cfvos.length, colors.length);
  const items: Array<{ index: number; color: string; value: { type: string; value?: number | string } }> = [];
  for (let i = 0; i < count; i++) {
    const c = cfvos[i]!;
    const numVal = c.val !== undefined && c.val !== '' && !Number.isNaN(Number(c.val)) ? Number(c.val) : c.val;
    items.push({
      index: i,
      color: colors[i]!,
      value: { type: c.type, ...(numVal !== undefined ? { value: numVal } : {}) },
    });
  }
  return items;
}

function parseDataBarInnerXml(innerXml: string): {
  min: { type: string; value?: number | string };
  max: { type: string; value?: number | string };
  positiveColor: string;
} | undefined {
  const cfvos: Array<{ type: string; val?: string }> = [];
  const cfvoRe = /<cfvo\b([^>]*)\/?>/gi;
  let m: RegExpExecArray | null;
  while ((m = cfvoRe.exec(innerXml)) !== null) {
    const attrs = m[1] ?? '';
    const t = /\btype=["']([^"']+)["']/i.exec(attrs)?.[1] ?? 'min';
    const v = /\bval=["']([^"']+)["']/i.exec(attrs)?.[1];
    cfvos.push({ type: t, val: v });
  }
  const rgb = /<color\b[^>]*\brgb=["']([0-9A-Fa-f]{6,8})["']/i.exec(innerXml)?.[1];
  const minRaw = cfvos[0] ?? { type: 'min' };
  const maxRaw = cfvos[1] ?? { type: 'max' };
  return {
    min: { type: minRaw.type, ...(minRaw.val !== undefined ? { value: Number(minRaw.val) || minRaw.val } : {}) },
    max: { type: maxRaw.type, ...(maxRaw.val !== undefined ? { value: Number(maxRaw.val) || maxRaw.val } : {}) },
    positiveColor: normalizeHex6(rgb) ?? '#5B9BD5',
  };
}

function dxfToUniverStyle(wb: Workbook, dxfId: number | undefined, themePalette: readonly string[]): UniverStyleData {
  if (dxfId === undefined) return {};
  const dxfs = (wb.styles as { dxfs?: DifferentialStyle[] }).dxfs;
  const dxf = dxfs?.[dxfId];
  if (!dxf) return {};
  const style: UniverStyleData = {};
  if (dxf.font) {
    if (dxf.font.bold) style.bl = 1;
    if (dxf.font.italic) style.it = 1;
    const cl = resolveXlsxColor(dxf.font.color, themePalette);
    if (cl) style.cl = { rgb: cl };
  }
  if (dxf.fill && dxf.fill.kind === 'pattern') {
    const bg = resolveXlsxColor(dxf.fill.fgColor ?? dxf.fill.bgColor, themePalette);
    if (bg) style.bg = { rgb: bg };
  }
  return style;
}

/** 从工作表提取 5 类高级 OOXML 资源（并把超链接挂载到 cellData 上）。 */
export function collectWorksheetResources(
  wb: Workbook,
  ws: Worksheet,
  sheetId: string,
  cellData: Record<number, Record<number, UniverCellData>>,
  themePalette: readonly string[],
  buckets: ResourceBuckets,
): void {
  // 1. AutoFilter
  const af = getAutoFilter(ws);
  if (af?.ref) {
    const parsed = parseA1Range(af.ref);
    if (parsed) {
      buckets.filters[sheetId] = { ref: parsed };
    }
  }

  // 2. Data Validations
  const dvs = listDataValidations(ws);
  if (dvs.length > 0) {
    const list: unknown[] = [];
    dvs.forEach((dv, idx) => {
      const ranges = parseSqrefToUniverRanges(dv.sqref);
      if (ranges.length === 0) return;
      let formula1 = dv.formula1;
      if (dv.type === 'list' && typeof formula1 === 'string') {
        const trimmed = formula1.trim();
        if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
          formula1 = trimmed.slice(1, -1);
        }
      }
      list.push({
        uid: `dv_${sheetId}_${idx}`,
        type: dv.type,
        ...(dv.operator ? { operator: dv.operator } : {}),
        ...(formula1 !== undefined ? { formula1 } : {}),
        ...(dv.formula2 !== undefined ? { formula2: dv.formula2 } : {}),
        allowBlank: dv.allowBlank ?? true,
        ...(dv.showErrorMessage !== undefined ? { showErrorMessage: dv.showErrorMessage } : {}),
        ...(dv.error ? { error: dv.error } : {}),
        ...(dv.errorTitle ? { errorTitle: dv.errorTitle } : {}),
        ...(dv.prompt ? { prompt: dv.prompt } : {}),
        ...(dv.promptTitle ? { promptTitle: dv.promptTitle } : {}),
        ranges,
      });
    });
    if (list.length > 0) buckets.dataValidations[sheetId] = list;
  }

  // 3. Conditional Formattings
  const cfs = ws.conditionalFormatting ?? [];
  if (cfs.length > 0) {
    const rulesOut: unknown[] = [];
    let cfIdx = 0;
    for (const cf of cfs) {
      const ranges = parseSqrefToUniverRanges(cf.sqref);
      if (ranges.length === 0) continue;
      for (const r of cf.rules) {
        const cfId = `cf_${sheetId}_${cfIdx++}`;
        const stopIfTrue = Boolean(r.stopIfTrue);
        if (r.type === 'cellIs' && r.operator) {
          const style = dxfToUniverStyle(wb, r.dxfId, themePalette);
          const v1 = Number(r.formulas[0] ?? 0);
          const isBetween = r.operator === 'between' || r.operator === 'notBetween';
          const v2 = isBetween ? Number(r.formulas[1] ?? 0) : undefined;
          rulesOut.push({
            cfId,
            ranges,
            stopIfTrue,
            rule: {
              type: 'highlightCell',
              subType: 'number',
              operator: r.operator,
              value: isBetween ? [v1, v2 ?? 0] : v1,
              style,
            },
          });
        } else if (r.type === 'expression' && r.formulas[0]) {
          const style = dxfToUniverStyle(wb, r.dxfId, themePalette);
          const f = r.formulas[0].startsWith('=') ? r.formulas[0] : `=${r.formulas[0]}`;
          rulesOut.push({
            cfId,
            ranges,
            stopIfTrue,
            rule: { type: 'highlightCell', subType: 'formula', value: f, style },
          });
        } else if (r.type === 'duplicateValues' || r.type === 'uniqueValues') {
          const style = dxfToUniverStyle(wb, r.dxfId, themePalette);
          rulesOut.push({
            cfId,
            ranges,
            stopIfTrue,
            rule: { type: 'highlightCell', subType: r.type, style },
          });
        } else if (r.type === 'colorScale' && r.innerXml) {
          const config = parseColorScaleInnerXml(r.innerXml);
          if (config) {
            rulesOut.push({
              cfId,
              ranges,
              stopIfTrue,
              rule: { type: 'colorScale', config },
            });
          }
        } else if (r.type === 'dataBar' && r.innerXml) {
          const parsed = parseDataBarInnerXml(r.innerXml);
          if (parsed) {
            rulesOut.push({
              cfId,
              ranges,
              stopIfTrue,
              rule: {
                type: 'dataBar',
                isShowValue: true,
                config: {
                  min: parsed.min,
                  max: parsed.max,
                  isGradient: true,
                  positiveColor: parsed.positiveColor,
                  nativeColor: '#FF5252',
                },
              },
            });
          }
        }
      }
    }
    if (rulesOut.length > 0) buckets.conditionalFormattings[sheetId] = rulesOut;
  }

  // 4. Legacy Comments -> Univer Sheet Notes
  const comments = listComments(ws);
  if (comments.length > 0) {
    const sheetNotes: Record<number, Record<number, unknown>> = {};
    comments.forEach((c, idx) => {
      const pos = parseA1Cell(c.ref);
      if (!pos) return;
      if (!sheetNotes[pos.row]) sheetNotes[pos.row] = {};
      sheetNotes[pos.row]![pos.col] = {
        id: `note_${sheetId}_${idx}`,
        row: pos.row,
        col: pos.col,
        width: 180,
        height: 84,
        note: c.text,
        show: Boolean(c.visible),
      };
    });
    if (Object.keys(sheetNotes).length > 0) buckets.notes[sheetId] = sheetNotes;
  }

  // 5. Hyperlinks -> cell.p.body.customRanges
  const links = listHyperlinks(ws);
  links.forEach((hl, idx) => {
    const pos = parseA1Cell(hl.ref.split(':')[0] ?? hl.ref);
    if (!pos) return;
    const url = hl.target ?? (hl.location ? `#${hl.location}` : undefined);
    if (!url) return;
    if (!cellData[pos.row]) cellData[pos.row] = {};
    const existing = cellData[pos.row]![pos.col] ?? {};
    const display =
      (existing.v !== undefined && existing.v !== null && String(existing.v) !== '' ? String(existing.v) : undefined) ??
      hl.display ??
      url;
    cellData[pos.row]![pos.col] = {
      ...existing,
      v: display,
      t: 1,
      p: buildHyperlinkDoc(display, url, hl.tooltip, `hl_${sheetId}_${idx}`),
    };
  });
}

export function finalizeResourceEntries(buckets: ResourceBuckets): UniverResourceEntry[] {
  const entries: UniverResourceEntry[] = [];
  if (Object.keys(buckets.filters).length > 0) {
    entries.push({ name: RES_FILTER, data: JSON.stringify(buckets.filters) });
  }
  if (Object.keys(buckets.dataValidations).length > 0) {
    entries.push({ name: RES_DATA_VALIDATION, data: JSON.stringify(buckets.dataValidations) });
  }
  if (Object.keys(buckets.conditionalFormattings).length > 0) {
    entries.push({ name: RES_CONDITIONAL_FORMATTING, data: JSON.stringify(buckets.conditionalFormattings) });
  }
  if (Object.keys(buckets.notes).length > 0) {
    entries.push({ name: RES_NOTE, data: JSON.stringify(buckets.notes) });
  }
  return entries;
}

function findResourceJson<T>(resources: UniverResourceEntry[] | undefined, name: string): T | undefined {
  const entry = resources?.find((r) => r.name === name);
  if (!entry?.data) return undefined;
  try {
    return JSON.parse(entry.data) as T;
  } catch {
    return undefined;
  }
}

function registerDxfFromUniverStyle(wb: Workbook, style: UniverStyleData | undefined): number | undefined {
  if (!style) return undefined;
  const fgHex = normalizeHex6(style.cl?.rgb);
  const bgHex = normalizeHex6(style.bg?.rgb);
  const hasFont = Boolean(style.bl === 1 || style.it === 1 || fgHex);
  const hasFill = Boolean(bgHex);
  if (!hasFont && !hasFill) return undefined;
  const dxf = makeDifferentialStyle({
    ...(hasFont
      ? {
          font: makeFont({
            ...(style.bl === 1 ? { bold: true } : {}),
            ...(style.it === 1 ? { italic: true } : {}),
            ...(fgHex ? { color: rgbColor(fgHex.slice(1)) } : {}),
          }),
        }
      : {}),
    ...(hasFill && bgHex ? { fill: makePatternFill({ patternType: 'solid', bgColor: rgbColor(bgHex.slice(1)), fgColor: rgbColor(bgHex.slice(1)) }) } : {}),
  });
  return addDxf(wb.styles, dxf);
}

/** 将 Univer resources（筛选/数据验证/条件格式/批注）写回 @office-kit/xlsx 工作表。 */
export function applyResourcesToWorksheet(
  wb: Workbook,
  ws: Worksheet,
  sheetId: string,
  resources: UniverResourceEntry[] | undefined,
): void {
  if (!resources || resources.length === 0) return;

  // 1. AutoFilter
  const filtersMap = findResourceJson<Record<string, { ref?: UniverRange }>>(resources, RES_FILTER);
  const af = filtersMap?.[sheetId];
  if (af?.ref) {
    setAutoFilter(ws, makeAutoFilter({ ref: formatA1Range(af.ref) }));
  }

  // 2. Data Validations
  const dvMap = findResourceJson<
    Record<
      string,
      Array<{
        type?: string;
        operator?: string;
        formula1?: string;
        formula2?: string;
        allowBlank?: boolean;
        showErrorMessage?: boolean;
        error?: string;
        errorTitle?: string;
        prompt?: string;
        promptTitle?: string;
        ranges?: UniverRange[];
      }>
    >
  >(resources, RES_DATA_VALIDATION);
  const dvRules = dvMap?.[sheetId] ?? [];
  const validDvTypes = new Set<DataValidationType>(['whole', 'decimal', 'list', 'date', 'time', 'textLength', 'custom']);
  const validDvOps = new Set<DataValidationOperator>([
    'between',
    'notBetween',
    'equal',
    'notEqual',
    'greaterThan',
    'greaterThanOrEqual',
    'lessThan',
    'lessThanOrEqual',
  ]);
  for (const r of dvRules) {
    if (!r.type || !validDvTypes.has(r.type as DataValidationType)) continue;
    const sqref = (r.ranges ?? []).map(formatA1Range).join(' ');
    if (!sqref) continue;
    let formula1 = r.formula1;
    if (r.type === 'list' && typeof formula1 === 'string' && formula1 !== '') {
      const t = formula1.trim();
      if (!t.startsWith('=') && !(t.startsWith('"') && t.endsWith('"'))) {
        formula1 = `"${t}"`;
      }
    }
    const op = r.operator && validDvOps.has(r.operator as DataValidationOperator)
      ? (r.operator as DataValidationOperator)
      : undefined;
    addDataValidation(
      ws,
      makeDataValidation({
        type: r.type as DataValidationType,
        sqref,
        ...(op ? { operator: op } : {}),
        ...(formula1 !== undefined ? { formula1 } : {}),
        ...(r.formula2 !== undefined ? { formula2: r.formula2 } : {}),
        ...(r.allowBlank !== undefined ? { allowBlank: r.allowBlank } : {}),
        ...(r.showErrorMessage !== undefined ? { showErrorMessage: r.showErrorMessage } : {}),
        ...(r.error ? { error: r.error } : {}),
        ...(r.errorTitle ? { errorTitle: r.errorTitle } : {}),
        ...(r.prompt ? { prompt: r.prompt } : {}),
        ...(r.promptTitle ? { promptTitle: r.promptTitle } : {}),
      }),
    );
  }

  // 3. Conditional Formattings
  const cfMap = findResourceJson<
    Record<
      string,
      Array<{
        ranges?: UniverRange[];
        stopIfTrue?: boolean;
        rule?: {
          type?: string;
          subType?: string;
          operator?: string;
          value?: unknown;
          style?: UniverStyleData;
          config?: unknown;
        };
      }>
    >
  >(resources, RES_CONDITIONAL_FORMATTING);
  const cfRules = cfMap?.[sheetId] ?? [];
  let priority = 1;
  for (const item of cfRules) {
    const sqref = (item.ranges ?? []).map(formatA1Range).join(' ');
    const rule = item.rule;
    if (!sqref || !rule) continue;
    let built: ConditionalFormattingRule | undefined;

    if (rule.type === 'highlightCell' && rule.subType === 'number' && rule.operator) {
      const dxfId = registerDxfFromUniverStyle(wb, rule.style);
      const formulas = Array.isArray(rule.value)
        ? rule.value.map((v) => String(v))
        : rule.value !== undefined
          ? [String(rule.value)]
          : ['0'];
      built = makeCfRule({
        type: 'cellIs',
        priority: priority++,
        operator: rule.operator as CellIsOperator,
        formulas,
        ...(dxfId !== undefined ? { dxfId } : {}),
        ...(item.stopIfTrue ? { stopIfTrue: true } : {}),
      });
    } else if (rule.type === 'highlightCell' && rule.subType === 'formula' && typeof rule.value === 'string') {
      const dxfId = registerDxfFromUniverStyle(wb, rule.style);
      const f = rule.value.startsWith('=') ? rule.value.slice(1) : rule.value;
      built = makeCfRule({
        type: 'expression',
        priority: priority++,
        formulas: [f],
        ...(dxfId !== undefined ? { dxfId } : {}),
        ...(item.stopIfTrue ? { stopIfTrue: true } : {}),
      });
    } else if (rule.type === 'highlightCell' && (rule.subType === 'duplicateValues' || rule.subType === 'uniqueValues')) {
      const dxfId = registerDxfFromUniverStyle(wb, rule.style);
      built = makeCfRule({
        type: rule.subType,
        priority: priority++,
        ...(dxfId !== undefined ? { dxfId } : {}),
        ...(item.stopIfTrue ? { stopIfTrue: true } : {}),
      });
    } else if (rule.type === 'colorScale' && Array.isArray(rule.config) && rule.config.length >= 2) {
      const stops = rule.config as Array<{ color?: string; value?: { type?: string; value?: unknown } }>;
      const cfvoXml = stops
        .map((st) => {
          const t = st.value?.type ?? 'min';
          const v = st.value?.value;
          return v !== undefined && v !== '' ? `<cfvo type="${t}" val="${String(v)}"/>` : `<cfvo type="${t}"/>`;
        })
        .join('');
      const colorXml = stops
        .map((st) => {
          const hex = normalizeHex6(st.color) ?? '#63BE7B';
          return `<color rgb="FF${hex.slice(1)}"/>`;
        })
        .join('');
      built = makeCfRule({
        type: 'colorScale',
        priority: priority++,
        innerXml: `<colorScale>${cfvoXml}${colorXml}</colorScale>`,
      });
    } else if (rule.type === 'dataBar' && rule.config && typeof rule.config === 'object') {
      const cfg = rule.config as {
        min?: { type?: string; value?: unknown };
        max?: { type?: string; value?: unknown };
        positiveColor?: string;
      };
      const minXml =
        cfg.min?.value !== undefined && cfg.min.value !== ''
          ? `<cfvo type="${cfg.min.type ?? 'min'}" val="${String(cfg.min.value)}"/>`
          : `<cfvo type="${cfg.min?.type ?? 'min'}"/>`;
      const maxXml =
        cfg.max?.value !== undefined && cfg.max.value !== ''
          ? `<cfvo type="${cfg.max.type ?? 'max'}" val="${String(cfg.max.value)}"/>`
          : `<cfvo type="${cfg.max?.type ?? 'max'}"/>`;
      const hex = normalizeHex6(cfg.positiveColor) ?? '#5B9BD5';
      built = makeCfRule({
        type: 'dataBar',
        priority: priority++,
        innerXml: `<dataBar>${minXml}${maxXml}<color rgb="FF${hex.slice(1)}"/></dataBar>`,
      });
    }

    if (built) {
      addConditionalFormatting(ws, makeConditionalFormatting({ sqref, rules: [built] }));
    }
  }

  // 4. Notes -> Legacy Comments
  const notesMap = findResourceJson<
    Record<string, Record<string, Record<string, { row?: number; col?: number; note?: string; show?: boolean }>>>
  >(resources, RES_NOTE);
  const sheetNotes = notesMap?.[sheetId];
  if (sheetNotes) {
    for (const [rKey, cols] of Object.entries(sheetNotes)) {
      const r0 = Number(rKey);
      for (const [cKey, n] of Object.entries(cols ?? {})) {
        const c0 = Number(cKey);
        if (!n?.note) continue;
        setComment(
          ws,
          makeLegacyComment({
            ref: formatA1Cell(r0, c0),
            author: '开卷办公',
            text: n.note,
            visible: Boolean(n.show),
          }),
        );
      }
    }
  }
}

/** 将单个单元格上的 Univer 超链接写回工作表。 */
export function writeCellHyperlinkToWorksheet(
  ws: Worksheet,
  row0: number,
  col0: number,
  cell: UniverCellData,
): void {
  const link = extractHyperlinkFromCell(cell);
  if (!link) return;
  const ref = formatA1Cell(row0, col0);
  if (link.url.startsWith('#')) {
    setHyperlink(ws, ref, {
      location: link.url.slice(1),
      ...(link.tooltip ? { tooltip: link.tooltip } : {}),
      display: link.display,
    });
  } else {
    try {
      setHyperlink(ws, ref, {
        target: link.url,
        ...(link.tooltip ? { tooltip: link.tooltip } : {}),
        display: link.display,
      });
    } catch {
      // 非法 URL 字符串时不阻断整份工作簿保存
    }
  }
}
