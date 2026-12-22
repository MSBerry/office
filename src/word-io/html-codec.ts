/**
 * KaijuanDocAst <-> Tiptap HTML 双向编解码器（纯 TypeScript，不依赖 DOM，可在任务进程高速运行）。
 */
import {
  createBlankWordAst,
  type DocAlign,
  type DocBlock,
  type DocInline,
  type DocParagraphBlock,
  type DocTableCell,
  type DocTextRun,
  type KaijuanDocAst,
} from '../shared/word.ts';

function escHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function unescapeHtml(s: string): string {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&#(\d+);/g, (_m, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, h) => String.fromCodePoint(parseInt(h, 16)));
}

function renderInlineToHtml(inl: DocInline): string {
  if (inl.kind === 'image') {
    return `<img src="data:${inl.mimeType};base64,${inl.dataBase64}" width="${inl.widthPx}" height="${inl.heightPx}" />`;
  }
  let html = escHtml(inl.text).replace(/\n/g, '<br>');
  const spanCss: string[] = [];
  if (inl.fontFamily) spanCss.push(`font-family: ${inl.fontFamily.replace(/["';]/g, '')}`);
  if (inl.fontSizePt) spanCss.push(`font-size: ${inl.fontSizePt}pt`);
  if (inl.colorHex) spanCss.push(`color: ${inl.colorHex}`);
  if (spanCss.length > 0) html = `<span style="${spanCss.join('; ')}">${html}</span>`;
  if (inl.highlight) html = `<mark data-color="${escHtml(inl.highlight)}" style="background-color: ${escHtml(inl.highlight)}">${html}</mark>`;
  if (inl.underline) html = `<u>${html}</u>`;
  if (inl.strike) html = `<s>${html}</s>`;
  if (inl.sub) html = `<sub>${html}</sub>`;
  if (inl.sup) html = `<sup>${html}</sup>`;
  if (inl.italic) html = `<em>${html}</em>`;
  if (inl.bold) html = `<strong>${html}</strong>`;
  if (inl.linkUrl) html = `<a href="${escHtml(inl.linkUrl)}" target="_blank" rel="noopener noreferrer">${html}</a>`;
  return html;
}

function renderParagraphToHtml(p: DocParagraphBlock, inList = false): string {
  const css: string[] = [];
  if (p.align) css.push(`text-align: ${p.align}`);
  if (p.firstLineIndentPt) css.push(`text-indent: ${p.firstLineIndentPt}pt`);
  if (p.lineSpacing) css.push(`line-height: ${p.lineSpacing}`);
  const styleAttr = css.length > 0 ? ` style="${css.join('; ')}"` : '';
  const inner = p.inlines.map(renderInlineToHtml).join('');
  if (inList) return `<li><p${styleAttr}>${inner}</p></li>`;
  if (p.headingLevel) return `<h${p.headingLevel}${styleAttr}>${inner}</h${p.headingLevel}>`;
  return `<p${styleAttr}>${inner}</p>`;
}

/** 将 KaijuanDocAst 转为供 Tiptap 3.35.3 编辑器加载的语义化 HTML */
export function astToEditorHtml(ast: KaijuanDocAst): string {
  const out: string[] = [];
  let openList: 'ul' | 'ol' | null = null;
  const closeList = (): void => {
    if (openList) {
      out.push(`</${openList}>`);
      openList = null;
    }
  };

  for (const blk of ast.blocks) {
    if (blk.kind === 'paragraph') {
      if (blk.list) {
        const tag = blk.list.kind === 'bullet' ? 'ul' : 'ol';
        if (openList !== tag) {
          closeList();
          openList = tag;
          out.push(`<${tag}>`);
        }
        out.push(renderParagraphToHtml(blk, true));
      } else {
        closeList();
        out.push(renderParagraphToHtml(blk, false));
      }
    } else if (blk.kind === 'table') {
      closeList();
      const rowsHtml = blk.rows
        .map((row) => {
          const cellsHtml = row
            .map((cell) => {
              const tag = cell.isHeader ? 'th' : 'td';
              const attrs: string[] = [];
              if (cell.colspan && cell.colspan > 1) attrs.push(`colspan="${cell.colspan}"`);
              if (cell.rowspan && cell.rowspan > 1) attrs.push(`rowspan="${cell.rowspan}"`);
              if (cell.fillHex) attrs.push(`style="background-color: ${cell.fillHex}"`);
              const attrStr = attrs.length > 0 ? ` ${attrs.join(' ')}` : '';
              const body = cell.paragraphs.map((p) => renderParagraphToHtml(p, false)).join('');
              return `<${tag}${attrStr}>${body}</${tag}>`;
            })
            .join('');
          return `<tr>${cellsHtml}</tr>`;
        })
        .join('');
      out.push(`<table><tbody>${rowsHtml}</tbody></table>`);
    }
  }
  closeList();
  return out.join('') || '<p></p>';
}

interface StyleFrame {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  sub?: boolean;
  sup?: boolean;
  colorHex?: string;
  highlight?: string;
  fontFamily?: string;
  fontSizePt?: number;
  linkUrl?: string;
}

function parseStyleAttr(styleStr: string): Record<string, string> {
  const map: Record<string, string> = {};
  for (const part of styleStr.split(';')) {
    const colon = part.indexOf(':');
    if (colon < 0) continue;
    const k = part.slice(0, colon).trim().toLowerCase();
    const v = part.slice(colon + 1).trim();
    if (k && v) map[k] = v;
  }
  return map;
}

function cssColorToHex(raw?: string): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim();
  const hex6 = /^#([0-9a-fA-F]{6})$/.exec(s);
  if (hex6) return `#${hex6[1]!.toUpperCase()}`;
  const hex3 = /^#([0-9a-fA-F]{3})$/.exec(s);
  if (hex3) {
    const [a, b, c] = hex3[1]!;
    return `#${a}${a}${b}${b}${c}${c}`.toUpperCase();
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(s);
  if (rgb) {
    const to2 = (n: string) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0').toUpperCase();
    return `#${to2(rgb[1]!)}${to2(rgb[2]!)}${to2(rgb[3]!)}`;
  }
  return undefined;
}

function parseAttrs(attrText: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrText)) !== null) {
    out[m[1]!.toLowerCase()] = unescapeHtml(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return out;
}

function parseFontSizePt(raw?: string): number | undefined {
  if (!raw) return undefined;
  const pt = /^(\d+(?:\.\d+)?)pt$/i.exec(raw.trim());
  if (pt) return Number(pt[1]);
  const px = /^(\d+(?:\.\d+)?)px$/i.exec(raw.trim());
  if (px) return Number((Number(px[1]) * 0.75).toFixed(1));
  return undefined;
}

/** 将 Tiptap 输出的 HTML 解析回 KaijuanDocAst（继承页面尺寸/页边距/页眉页脚） */
export function editorHtmlToAst(html: string, baseAst?: KaijuanDocAst): KaijuanDocAst {
  const ast: KaijuanDocAst = {
    page: baseAst ? { ...baseAst.page } : createBlankWordAst().page,
    ...(baseAst?.headerText ? { headerText: baseAst.headerText } : {}),
    ...(baseAst?.footerText ? { footerText: baseAst.footerText } : {}),
    blocks: [],
  };

  const tokenRe = /<(\/)?([a-zA-Z0-9]+)([^>]*)>|([^<]+)/g;
  const listStack: Array<'bullet' | 'ordered'> = [];
  const styleStack: StyleFrame[] = [{}];

  let curTable: DocTableCell[][] | null = null;
  let curRow: DocTableCell[] | null = null;
  let curCell: DocTableCell | null = null;
  let curPara: DocParagraphBlock | null = null;

  const currentStyle = (): StyleFrame => styleStack[styleStack.length - 1] ?? {};

  const pushPara = (p: DocParagraphBlock): void => {
    if (curCell) curCell.paragraphs.push(p);
    else ast.blocks.push(p);
  };

  const ensurePara = (): DocParagraphBlock => {
    if (!curPara) {
      curPara = {
        kind: 'paragraph',
        ...(listStack.length > 0
          ? { list: { kind: listStack[listStack.length - 1]!, level: Math.max(0, listStack.length - 1) } }
          : {}),
        inlines: [],
      };
    }
    return curPara;
  };

  const flushPara = (): void => {
    if (curPara) {
      pushPara(curPara);
      curPara = null;
    }
  };

  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(html)) !== null) {
    if (m[4] !== undefined) {
      const txt = unescapeHtml(m[4]);
      if (txt === '' || (curPara === null && txt.trim() === '')) continue;
      const p = ensurePara();
      const st = currentStyle();
      const run: DocTextRun = {
        kind: 'text',
        text: txt,
        ...(st.bold ? { bold: true } : {}),
        ...(st.italic ? { italic: true } : {}),
        ...(st.underline ? { underline: true } : {}),
        ...(st.strike ? { strike: true } : {}),
        ...(st.sub ? { sub: true } : {}),
        ...(st.sup ? { sup: true } : {}),
        ...(st.colorHex ? { colorHex: st.colorHex } : {}),
        ...(st.highlight ? { highlight: st.highlight } : {}),
        ...(st.fontFamily ? { fontFamily: st.fontFamily } : {}),
        ...(st.fontSizePt ? { fontSizePt: st.fontSizePt } : {}),
        ...(st.linkUrl ? { linkUrl: st.linkUrl } : {}),
      };
      p.inlines.push(run);
      continue;
    }

    const isClose = m[1] === '/';
    const tag = m[2]!.toLowerCase();
    const attrText = m[3] ?? '';
    const isSelfClosing = attrText.trim().endsWith('/') || tag === 'br' || tag === 'img' || tag === 'hr';

    if (isClose) {
      if (tag === 'p' || /^h[1-6]$/.test(tag) || tag === 'pre') {
        flushPara();
      } else if (tag === 'li') {
        flushPara();
      } else if (tag === 'ul' || tag === 'ol') {
        flushPara();
        listStack.pop();
      } else if (tag === 'td' || tag === 'th') {
        flushPara();
        if (curCell && curRow) {
          if (curCell.paragraphs.length === 0) curCell.paragraphs.push({ kind: 'paragraph', inlines: [] });
          curRow.push(curCell);
        }
        curCell = null;
      } else if (tag === 'tr') {
        if (curRow && curTable && curRow.length > 0) curTable.push(curRow);
        curRow = null;
      } else if (tag === 'table') {
        if (curTable && curTable.length > 0) {
          ast.blocks.push({ kind: 'table', rows: curTable });
        }
        curTable = null;
      } else if (
        ['strong', 'b', 'em', 'i', 'u', 's', 'del', 'strike', 'sub', 'sup', 'mark', 'span', 'a', 'code'].includes(tag)
      ) {
        if (styleStack.length > 1) styleStack.pop();
      }
      continue;
    }

    const attrs = parseAttrs(attrText);
    const css = attrs.style ? parseStyleAttr(attrs.style) : {};

    if (tag === 'ul') {
      flushPara();
      listStack.push('bullet');
    } else if (tag === 'ol') {
      flushPara();
      listStack.push('ordered');
    } else if (tag === 'table') {
      flushPara();
      curTable = [];
    } else if (tag === 'tr' && curTable) {
      curRow = [];
    } else if ((tag === 'td' || tag === 'th') && curRow) {
      const colspan = attrs.colspan ? Number(attrs.colspan) : undefined;
      const rowspan = attrs.rowspan ? Number(attrs.rowspan) : undefined;
      const fillHex = cssColorToHex(css['background-color'] ?? css.background);
      curCell = {
        ...(colspan && colspan > 1 ? { colspan } : {}),
        ...(rowspan && rowspan > 1 ? { rowspan } : {}),
        ...(fillHex ? { fillHex } : {}),
        ...(tag === 'th' ? { isHeader: true } : {}),
        paragraphs: [],
      };
    } else if (tag === 'p' || /^h[1-6]$/.test(tag) || tag === 'pre') {
      flushPara();
      const align = css['text-align'] as DocAlign | undefined;
      const indent = parseFontSizePt(css['text-indent']);
      const lh = css['line-height'] ? Number(css['line-height']) : undefined;
      curPara = {
        kind: 'paragraph',
        ...(/^h[1-6]$/.test(tag) ? { headingLevel: Number(tag[1]) as 1 | 2 | 3 | 4 | 5 | 6 } : {}),
        ...(align && ['left', 'center', 'right', 'justify'].includes(align) ? { align } : {}),
        ...(indent && indent > 0 ? { firstLineIndentPt: indent } : {}),
        ...(lh && Number.isFinite(lh) && lh > 0.5 && lh < 5 ? { lineSpacing: lh } : {}),
        ...(listStack.length > 0 && !curCell
          ? { list: { kind: listStack[listStack.length - 1]!, level: Math.max(0, listStack.length - 1) } }
          : {}),
        inlines: [],
      };
    } else if (tag === 'br') {
      const p = ensurePara();
      p.inlines.push({ kind: 'text', text: '\n' });
    } else if (tag === 'img') {
      const src = attrs.src ?? '';
      const dataMatch = /^data:(image\/(?:png|jpeg|jpg));base64,(.+)$/i.exec(src);
      if (dataMatch) {
        const mimeType: 'image/png' | 'image/jpeg' = dataMatch[1]!.toLowerCase().includes('png')
          ? 'image/png'
          : 'image/jpeg';
        const p = ensurePara();
        p.inlines.push({
          kind: 'image',
          dataBase64: dataMatch[2]!,
          mimeType,
          widthPx: Math.max(16, Number(attrs.width ?? 240) || 240),
          heightPx: Math.max(16, Number(attrs.height ?? 140) || 140),
        });
      }
    } else if (
      ['strong', 'b', 'em', 'i', 'u', 's', 'del', 'strike', 'sub', 'sup', 'mark', 'span', 'a', 'code'].includes(tag)
    ) {
      if (!isSelfClosing) {
        const next: StyleFrame = { ...currentStyle() };
        if (tag === 'strong' || tag === 'b') next.bold = true;
        if (tag === 'em' || tag === 'i') next.italic = true;
        if (tag === 'u') next.underline = true;
        if (tag === 's' || tag === 'del' || tag === 'strike') next.strike = true;
        if (tag === 'sub') next.sub = true;
        if (tag === 'sup') next.sup = true;
        if (tag === 'code') next.fontFamily = 'Consolas';
        if (tag === 'a' && attrs.href) next.linkUrl = attrs.href;
        if (tag === 'mark') next.highlight = attrs['data-color'] ?? css['background-color'] ?? 'yellow';
        const colorHex = cssColorToHex(css.color);
        if (colorHex) next.colorHex = colorHex;
        if (css['font-family']) next.fontFamily = css['font-family'].split(',')[0]?.replace(/["']/g, '').trim();
        const fsPt = parseFontSizePt(css['font-size']);
        if (fsPt) next.fontSizePt = fsPt;
        styleStack.push(next);
      }
    }
  }

  flushPara();
  if (ast.blocks.length === 0) {
    ast.blocks.push({ kind: 'paragraph', inlines: [] });
  }
  return ast;
}
