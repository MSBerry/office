import { classify } from './classify.ts';

export interface AuditedPkg {
  name: string;
  version: string;
  license?: string;
  /** npm ls --long 给的安装路径。没有就表示这个包在本平台没装，不会进安装包。 */
  path?: string;
}

export interface AllowEntry {
  license: string;
  reason: string;
  confirmedBy: string;
  date: string;
}

export interface Report {
  ok: boolean;
  denied: { name: string; version: string; license: string }[];
  needsReview: { name: string; version: string; license: string }[];
  notInstalled: string[];
  allowed: number;
  permissive: number;
}

export function audit(pkgs: readonly AuditedPkg[], allowlist: Readonly<Record<string, AllowEntry>>): Report {
  const report: Report = { ok: true, denied: [], needsReview: [], notInstalled: [], allowed: 0, permissive: 0 };

  for (const pkg of pkgs) {
    if (pkg.path === undefined) {
      report.notInstalled.push(pkg.name);
      continue;
    }
    const license = pkg.license ?? '';
    const verdict = classify(pkg.license);
    if (verdict === 'permissive') {
      report.permissive++;
      continue;
    }
    if (verdict === 'deny') {
      // 强 copyleft 不收白名单：真要用就得换依赖
      report.denied.push({ name: pkg.name, version: pkg.version, license });
      continue;
    }
    const entry = allowlist[`${pkg.name}@${pkg.version}`];
    if (entry !== undefined && entry.license === license) {
      report.allowed++;
      continue;
    }
    report.needsReview.push({ name: pkg.name, version: pkg.version, license });
  }

  report.ok = report.denied.length === 0 && report.needsReview.length === 0;
  return report;
}
