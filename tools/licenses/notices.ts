// 生成 THIRD_PARTY_NOTICES：自动汇总生产依赖的许可证全文，再接上手工补充清单。
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

interface LsNode {
  version?: string;
  path?: string;
  dependencies?: Record<string, LsNode>;
}

const LICENSE_FILE = /^(LICENSE|LICENCE|COPYING)(\.|$)/i;

function flatten(root: LsNode): { name: string; version: string; path: string }[] {
  const seen = new Map<string, { name: string; version: string; path: string }>();
  const walk = (node: LsNode): void => {
    for (const [name, info] of Object.entries(node.dependencies ?? {})) {
      if (info.path !== undefined) {
        const key = `${name}@${info.version ?? ''}`;
        if (!seen.has(key)) seen.set(key, { name, version: info.version ?? '', path: info.path });
      }
      walk(info);
    }
  };
  walk(root);
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function licenseText(dir: string): string {
  const hit = existsSync(dir) ? readdirSync(dir).find((f) => LICENSE_FILE.test(f)) : undefined;
  if (hit === undefined) return '（这个包没有附许可证文件，许可证见上面一行的 SPDX 标识）';
  return readFileSync(join(dir, hit), 'utf8').trim();
}

function licenseId(dir: string): string {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { license?: string };
    return pkg.license ?? '(未声明)';
  } catch {
    return '(未声明)';
  }
}

const tree = JSON.parse(
  execSync('npm ls --omit=dev --json --all --long', {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  }),
) as LsNode;

const pkgs = flatten(tree);
const parts = [
  '# 第三方许可声明',
  '',
  '开卷办公（kaijuan-office）本身以 Apache-2.0 发布。下面是随安装包分发的第三方组件及其许可证。',
  `本文件由 \`npm run notices\` 生成于 ${new Date().toISOString().slice(0, 10)}，请勿手工编辑。`,
  '手工维护的部分见 `tools/licenses/supplement.md`。',
  '',
];

for (const pkg of pkgs) {
  parts.push(`## ${pkg.name}@${pkg.version}`, '', `许可证：${licenseId(pkg.path)}`, '', '```', licenseText(pkg.path), '```', '');
}

parts.push('---', '', readFileSync(join(import.meta.dirname, 'supplement.md'), 'utf8').trim(), '');

writeFileSync(join(import.meta.dirname, '../../THIRD_PARTY_NOTICES.md'), parts.join('\n'), 'utf8');
console.log(`THIRD_PARTY_NOTICES.md 已生成，收录 ${pkgs.length} 个包`);
