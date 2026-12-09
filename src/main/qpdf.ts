// qpdf 封装（设计 §7.5 + M0 第 4 项退路：Apache-2.0 qpdf 12.4.3 完成 AES-256 / AES-128 加密与去密码）。
// ⚠️ 安全约定：密码参数绝不写入任何日志或错误消息中。
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

export interface EncryptPdfOptions {
  openPassword: string;
  ownerPassword: string;
  /** 默认 AES-256；勾选「兼容旧阅读器」时为 true，使用 AES-128。 */
  compatOldReaders: boolean;
  forbidPrint: boolean;
  forbidCopy: boolean;
  forbidModify: boolean;
}

export function resolveQpdfExecutable(): string {
  const candidates = [
    process.env.KAIJUAN_QPDF_DIR !== undefined ? join(process.env.KAIJUAN_QPDF_DIR, 'qpdf.exe') : undefined,
    join(__dirname, '../../vendor/qpdf/qpdf.exe'),
    join(process.cwd(), 'vendor/qpdf/qpdf.exe'),
  ].filter((p): p is string => p !== undefined);

  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  throw new Error('未找到内置 qpdf.exe（请先运行 npm run qpdf:fetch）');
}

/** 构造传给 qpdf 的命令行参数数组（不经 shell 拼接，避免密码中特殊字符被转义或泄漏）。 */
export function buildEncryptArgs(
  inputPath: string,
  outputPath: string,
  options: EncryptPdfOptions,
): string[] {
  const userPw = options.openPassword;
  // 若仅设打开密码未设权限密码，令 owner 密码等于打开密码，防止空 owner 密码绕过权限限制
  const ownerPw = options.ownerPassword !== '' ? options.ownerPassword : userPw;
  if (userPw === '' && ownerPw === '') {
    throw new Error('请至少设置打开密码或权限密码');
  }

  const keyLength = options.compatOldReaders ? '128' : '256';
  const args: string[] = ['--encrypt', userPw, ownerPw, keyLength];
  if (options.compatOldReaders) {
    args.push('--use-aes=y');
  }
  args.push(`--print=${options.forbidPrint ? 'none' : 'full'}`);
  args.push(`--extract=${options.forbidCopy ? 'n' : 'y'}`);
  args.push(`--modify=${options.forbidModify ? 'none' : 'all'}`);
  args.push('--', inputPath, outputPath);
  return args;
}

export function buildDecryptArgs(
  inputPath: string,
  outputPath: string,
  password: string,
): string[] {
  return [`--password=${password}`, '--decrypt', inputPath, outputPath];
}

function runQpdf(args: string[], signal?: AbortSignal): Promise<void> {
  const exe = resolveQpdfExecutable();
  return new Promise((resolve, reject) => {
    const child = execFile(exe, args, { windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, _stdout, stderr) => {
      if (err === null) {
        resolve();
        return;
      }
      // qpdf 退出码 3 表示有非致命警告但输出文件已正常生成
      const code = (err as NodeJS.ErrnoException & { code?: number }).code;
      if (code === 3) {
        resolve();
        return;
      }
      const lower = String(stderr || '').toLowerCase();
      if (lower.includes('invalid password')) {
        reject(new Error('密码不正确，请重新输入'));
        return;
      }
      if (signal?.aborted) {
        reject(new Error('CANCELLED'));
        return;
      }
      // 不把含密码的命令参数回显到错误里
      reject(new Error(`qpdf 处理失败：${stderr.trim() || '未知错误'}`));
    });

    if (signal !== undefined) {
      const onAbort = (): void => {
        child.kill();
      };
      if (signal.aborted) child.kill();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

export async function encryptPdfWithQpdf(
  inputPath: string,
  outputPath: string,
  options: EncryptPdfOptions,
  signal?: AbortSignal,
): Promise<void> {
  await runQpdf(buildEncryptArgs(inputPath, outputPath, options), signal);
}

export async function decryptPdfWithQpdf(
  inputPath: string,
  outputPath: string,
  password: string,
  signal?: AbortSignal,
): Promise<void> {
  await runQpdf(buildDecryptArgs(inputPath, outputPath, password), signal);
}
