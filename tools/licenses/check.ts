// 许可证闸门。打包前跑：生产依赖里出现 GPL / AGPL 就直接失败（设计 §2）。
// 用 node 直接跑 .ts，所以相对导入都带 .ts 后缀。
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { audit, type AllowEntry, type AuditedPkg } from './audit.ts';

interface LsNode {
  version?: string;
  path?: string;
  dependencies?: Record<string, LsNode>;
}

/** npm ls 的树是嵌套的，同一个包可能出现多次，按 name@version 去重。 */
function flatten(root: LsNode): AuditedPkg[] {
  const seen = new Map<string, AuditedPkg>();
  const walk = (node: LsNode): void => {
    for (const [name, info] of Object.entries(node.dependencies ?? {})) {
      const version = info.version ?? 'None';
      const key = `${name}@${version}`;
      if (!seen.has(key)) {
        seen.set(key, { name, version, path: info.path, license: licenseOf(info.path) });
      }
      walk(info);
    }
  };
  walk(root);
  return [...seen.values()];
}

/**
 * 从包自己的 package.json 读 license。
 * ⚠️ 别用 npm ls 自己给的 license 字段：实测 103 个生产依赖里只有 57 个有，剩下的是空。
 */
function licenseOf(path: string | undefined): string | undefined {
  if (path === undefined) return undefined;
  try {
    const pkg = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8')) as {
      license?: string | { type?: string };
      licenses?: { type?: string }[];
    };
    if (typeof pkg.license === 'string') return pkg.license;
    if (typeof pkg.license?.type === 'string') return pkg.license.type; // 很老的包这么写
    const legacy = pkg.licenses?.map((l) => l.type).filter((t): t is string => typeof t === 'string');
    return legacy !== undefined && legacy.length > 0 ? legacy.join(' OR ') : undefined;
  } catch {
    return undefined;
  }
}

const tree = JSON.parse(
  execSync('npm ls --omit=dev --json --all --long', {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  }),
) as LsNode;

const allowlist = JSON.parse(
  readFileSync(join(import.meta.dirname, 'allowlist.json'), 'utf8'),
) as Record<string, AllowEntry>;

const report = audit(flatten(tree), allowlist);

console.log(`宽松 ${report.permissive} 个，白名单确认 ${report.allowed} 个，本平台未安装 ${report.notInstalled.length} 个`);
for (const p of report.denied) console.error(`拒绝  ${p.name}@${p.version}  ${p.license}  —— GPL / AGPL 不可用，请更换依赖`);
for (const p of report.needsReview) {
  console.error(`待确认 ${p.name}@${p.version}  ${p.license || '(没有 license 字段)'}`);
}
if (!report.ok) {
  console.error('\n许可证闸门未通过。确认无误的条目加进 tools/licenses/allowlist.json，格式：');
  console.error('  "包名@版本": { "license": "实际许可证串", "reason": "为什么可以用、有什么义务", "confirmedBy": "谁", "date": "YYYY-MM-DD" }');
  process.exit(1);
}
console.log('许可证闸门通过');
