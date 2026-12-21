/**
 * 从命令行参数里挑出要打开的受支持文档（PDF 或电子表格）。
 * argv[0] 永远是可执行文件，跳过；开发模式下 argv[1] 是 out/main/index.cjs，
 * 靠扩展名白名单把它排除掉。
 */
const OPENABLE_EXT_RE = /\.(pdf|xlsx|csv|tsv|docx|md|txt)$/i;

export function openablePathsFromArgv(argv: readonly string[]): string[] {
  return argv.slice(1).filter((arg) => !arg.startsWith('-') && OPENABLE_EXT_RE.test(arg));
}

export function openablePathFromArgv(argv: readonly string[]): string | undefined {
  return openablePathsFromArgv(argv)[0];
}

/** 保留旧导出名兼容既有单测。 */
export function pdfPathFromArgv(argv: readonly string[]): string | undefined {
  return argv.slice(1).find((arg) => !arg.startsWith('-') && /\.pdf$/i.test(arg));
}
