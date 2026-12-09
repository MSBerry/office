// 打印页 HTML 组装错了会导致多打一张空白尾页或标题 XSS 注入。
import { describe, expect, it } from 'vitest';
import { buildPrintHtml } from './print.ts';

describe('打印页 HTML 组装', () => {
  // 钉住标题里的 HTML 特殊字符必须转义
  it('标题特殊字符会被转义', () => {
    const html = buildPrintHtml(
      [{ dataUrl: 'data:image/png;base64,AA==', widthPt: 595, heightPt: 842 }],
      '合同<1>&"2".pdf',
    );
    expect(html).toContain('<title>合同&lt;1&gt;&amp;&quot;2&quot;.pdf</title>');
  });

  // 钉住多页打印时中间页强制分页、最后一页不强制分页（避免多吐一张白纸）
  it('非末页分页且末页不额外分页', () => {
    const html = buildPrintHtml(
      [
        { dataUrl: 'data:image/png;base64,P1', widthPt: 595, heightPt: 842 },
        { dataUrl: 'data:image/png;base64,P2', widthPt: 842, heightPt: 595 },
      ],
      'test.pdf',
    );
    expect(html).toContain('width:595pt;height:842pt;page-break-after:always;break-after:page;');
    expect(html).toContain('width:842pt;height:595pt;page-break-after:auto;break-after:auto;');
  });
});
