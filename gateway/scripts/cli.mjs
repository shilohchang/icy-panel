#!/usr/bin/env node
/**
 * CLI 入口适配器：生产环境（npm prune --omit=dev 之后）跑编译产物，
 * 开发环境没有 dist 时自动回退到 tsx 跑源码。
 *   npm run cli -- user:list
 */
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);

const run = (bin, argv) => {
  const r = spawnSync(bin, argv, { stdio: 'inherit', cwd: root });
  process.exit(r.status ?? 0);
};

const dist = path.join(root, 'dist', 'cli.js');
if (existsSync(dist)) run(process.execPath, [dist, ...args]);

const tsx = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs');
if (existsSync(tsx)) run(process.execPath, [tsx, path.join(root, 'src', 'cli.ts'), ...args]);

console.error('\n  未找到编译产物，也没有 tsx。请先执行：npm install && npm run build\n');
process.exit(1);
