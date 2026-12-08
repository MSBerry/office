import { app } from 'electron';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Bounds } from './geometry.ts';
import type { RecentEntry } from './recent.ts';

export interface Persisted {
  window?: Bounds & { maximized: boolean };
  recent?: RecentEntry[];
}

function file(): string {
  return join(app.getPath('userData'), 'state.json');
}

/** 读不出来就用空状态：第一次启动、文件被人改坏、磁盘读失败都走这条，不弹错。 */
export function load(): Persisted {
  try {
    return JSON.parse(readFileSync(file(), 'utf8')) as Persisted;
  } catch {
    return {};
  }
}

/**
 * 先写同目录临时文件，再改名覆盖。写一半断电也不会留下半份坏 JSON。
 * M2 的「原子保存」用的是同一套路，到时候抽成公共函数。
 */
export function save(next: Persisted): void {
  const target = file();
  mkdirSync(dirname(target), { recursive: true });
  const tmp = `${target}.tmp`;
  writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
  renameSync(tmp, target);
}

export function update(patch: Partial<Persisted>): void {
  save({ ...load(), ...patch });
}
