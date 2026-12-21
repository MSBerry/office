// 双击 .pdf 时 Windows 把路径塞在命令行里。开发模式下 argv 里还夹着脚本路径和各种开关，
// 挑错了就会去打开一个不存在的「文件」。
import { describe, expect, it } from 'vitest';
import { openablePathFromArgv, openablePathsFromArgv, pdfPathFromArgv } from './argv.ts';

describe('从命令行挑出要打开的 PDF', () => {
  // 钉住打包后的形态：argv[0] 是 exe，argv[1] 就是文件
  it('打包后双击文件', () => {
    expect(pdfPathFromArgv(['C:\\App\\kaijuan-office.exe', 'C:\\a\\合同.pdf'])).toBe('C:\\a\\合同.pdf');
  });

  // 钉住开发模式：argv[1] 是 out/main/index.cjs，不能当成要打开的文件
  it('开发模式下跳过脚本路径', () => {
    expect(pdfPathFromArgv(['electron.exe', 'out/main/index.cjs', 'C:\\a\\b.pdf'])).toBe('C:\\a\\b.pdf');
  });

  // 钉住开关不会被当成文件
  it('只有开关时返回 undefined', () => {
    expect(pdfPathFromArgv(['electron.exe', '--smoke-job', '--no-sandbox'])).toBeUndefined();
  });

  // 钉住大小写：Windows 上 .PDF 和 .pdf 是同一回事
  it('扩展名大小写都认', () => {
    expect(pdfPathFromArgv(['app.exe', 'D:\\x\\Y.PDF'])).toBe('D:\\x\\Y.PDF');
  });

  // 钉住非 PDF 不认：别把拖进来的 docx 当 PDF 打开
  it('非 PDF 不认', () => {
    expect(pdfPathFromArgv(['app.exe', 'D:\\x\\y.docx'])).toBeUndefined();
  });

  // 钉住只认第一个：一次双击只打开一个文件
  it('多个 PDF 只取第一个', () => {
    expect(pdfPathFromArgv(['app.exe', 'a.pdf', 'b.pdf'])).toBe('a.pdf');
  });

  // 钉住空参数不炸
  it('只有 exe 时返回 undefined', () => {
    expect(pdfPathFromArgv(['app.exe'])).toBeUndefined();
  });

  it('openablePathFromArgv 同时支持 .pdf / .xlsx / .csv / .tsv / .docx / .md / .txt', () => {
    expect(openablePathFromArgv(['app.exe', 'D:\\报表.xlsx'])).toBe('D:\\报表.xlsx');
    expect(openablePathFromArgv(['app.exe', 'D:\\data.CSV'])).toBe('D:\\data.CSV');
    expect(openablePathFromArgv(['app.exe', 'D:\\data.tsv'])).toBe('D:\\data.tsv');
    expect(openablePathFromArgv(['app.exe', 'D:\\公文.docx'])).toBe('D:\\公文.docx');
    expect(openablePathFromArgv(['app.exe', 'D:\\说明.md'])).toBe('D:\\说明.md');
    expect(openablePathFromArgv(['app.exe', 'D:\\通知.TXT'])).toBe('D:\\通知.TXT');
    expect(openablePathFromArgv(['app.exe', 'D:\\archive.zip'])).toBeUndefined();
  });

  it('openablePathsFromArgv 保留多个混合受支持文档并过滤开关与无关扩展名', () => {
    expect(
      openablePathsFromArgv([
        'electron.exe',
        'out/main/index.cjs',
        '--user-data-dir=C:\\tmp',
        'D:\\合同.pdf',
        'D:\\忽略.zip',
        'D:\\财务.xlsx',
        'D:\\报告.docx',
      ]),
    ).toEqual(['D:\\合同.pdf', 'D:\\财务.xlsx', 'D:\\报告.docx']);
  });
});
