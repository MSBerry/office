/**
 * 从命令行参数里挑出要打开的 PDF。
 * argv[0] 永远是可执行文件，跳过；开发模式下 argv[1] 是 out/main/index.cjs，
 * 靠「必须以 .pdf 结尾」把它排除掉。
 */
export function pdfPathFromArgv(argv: readonly string[]): string | undefined {
  return argv.slice(1).find((arg) => !arg.startsWith('-') && /\.pdf$/i.test(arg));
}
