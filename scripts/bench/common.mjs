import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { cpus, totalmem, release, platform, arch } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

export const root = fileURLToPath(new URL('../../', import.meta.url));
export const seed = 81219;
export const stamp = new Date().toISOString().replace(/[:.]/g, '-');

export async function report(name) {
  const directory = join(root, 'build', 'wp8-h', `${stamp}-${name}`);
  await mkdir(directory, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  const files = git(
    'ls-files',
    '-co',
    '--exclude-standard',
    '--',
    'apps/web',
    'apps/sync-server',
    'packages',
    'tests/support',
    'package-lock.json',
  )
    .trim()
    .split(/\r?\n/)
    .sort();
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(file);
    hash.update(await readFile(join(root, file)));
  }
  const result = {
    name,
    seed,
    started: new Date().toISOString(),
    commit: git('rev-parse', 'HEAD').trim(),
    sourceSha256: hash.digest('hex'),
    node: process.version,
    os: `${platform()} ${release()} ${arch()}`,
    cpu: cpus()[0]?.model,
    logicalCpus: cpus().length,
    ramBytes: totalmem(),
    observations: {},
  };
  const save = async () =>
    writeFile(join(directory, 'result.json'), JSON.stringify(result, null, 2));
  await save();
  return { directory, result, save };
}

export function summarize(rawMs) {
  const sorted = [...rawMs].sort((a, b) => a - b);
  const percentile = (p) => sorted[Math.ceil(p * sorted.length) - 1];
  return { n: rawMs.length, p50: percentile(0.5), p95: percentile(0.95), rawMs };
}

export async function measure(fn, samples = 20, warmup = 3) {
  const raw = [];
  for (let i = -warmup; i < samples; i++) {
    const start = performance.now();
    await fn(i);
    if (i >= 0) raw.push(performance.now() - start);
  }
  return { warmup, ...summarize(raw) };
}

export function fixture(index) {
  const code = (Math.imul(index + seed, 2654435761) >>> 0).toString(16);
  return {
    title: `合成笔记 ${code}`,
    text: `本地优先全文检索，实验编号 ${code}。中文笔记与 English mixed content。`,
  };
}
