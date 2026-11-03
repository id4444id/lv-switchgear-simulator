#!/usr/bin/env node
// I1-02 配置构建同源脚本。
//
// 配置唯一来源:  sim-core/config-data/
// 生成产物目录:  frontend/public/data/
//
// 用法:
//   node scripts/sync-config.mjs             默认: 同步受管配置文件到前端(可清理失效受管文件)
//   node scripts/sync-config.mjs --check     只比较不写入, 有差异时退出码 1
//   node scripts/sync-config.mjs --manifest  生成 frontend/public/data/manifest.json
//
// 受管白名单 = sim-core/config-data/ 下除 NON_SYNC 外的全部 *.json。
// 清理范围只限"scenario_*.json 或白名单名"的文件, 绝不动 public/data 下其他资源(图片等)。
// manifest.json(public 侧)是本脚本 --manifest 的生成物, 不是受管文件。
//
// 仅用 Node 内置模块(fs/crypto/path/url), 兼容 Node 18。

import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_DIR = path.join(ROOT, 'sim-core', 'config-data');
const TARGET_DIR = path.join(ROOT, 'frontend', 'public', 'data');
const TOPOLOGY_FILE = 'topology.v2.json';

// 不参与前端同步的文件: manifest.json 是源侧场景目录(I1-05 另行处理);
// 其余三个仅内核 CLI 使用, 前端不消费。
const NON_SYNC = new Set([
  'manifest.json',
  'loads.v3.json',
  'redundancy_map.json',
  'load_shedding_profiles.json',
]);

const args = process.argv.slice(2);
const MODE = args.includes('--manifest')
  ? 'manifest'
  : args.includes('--check')
    ? 'check'
    : 'sync';

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const sha12 = (buf) => sha256(buf).slice(0, 12);

function die(message) {
  console.error(`sync-config: ${message}`);
  process.exit(1);
}

// 白名单: 源目录下除 NON_SYNC 外的全部 *.json(以实际文件为准), 按名称排序。
function getWhitelist() {
  if (!existsSync(SOURCE_DIR)) {
    die(`配置源目录不存在: ${path.relative(ROOT, SOURCE_DIR)}`);
  }
  return readdirSync(SOURCE_DIR)
    .filter((name) => name.endsWith('.json') && !NON_SYNC.has(name))
    .sort();
}

// 受管命名: 白名单名, 或历史遗留的场景文件名(如源中已删除的 scenario_*.json)。
function isManagedName(name, whitelistSet) {
  return whitelistSet.has(name) || /^scenario_.+\.json$/.test(name);
}

function compareState(name, whitelistSet) {
  const sourcePath = path.join(SOURCE_DIR, name);
  const targetPath = path.join(TARGET_DIR, name);
  const sourceBuf = readFileSync(sourcePath);
  if (!existsSync(targetPath)) return { state: 'missing', sourceBuf, targetPath };
  const targetBuf = readFileSync(targetPath);
  if (!sourceBuf.equals(targetBuf)) return { state: 'mismatch', sourceBuf, targetBuf, targetPath };
  return { state: 'same', sourceBuf, targetBuf, targetPath };
}

function ensureTargetDir() {
  if (!existsSync(TARGET_DIR)) mkdirSync(TARGET_DIR, { recursive: true });
}

// 收集 public 侧多余受管文件(仅限受管命名, 绝不触碰其他资源)。
function listStaleFiles(whitelistSet) {
  if (!existsSync(TARGET_DIR)) return [];
  return readdirSync(TARGET_DIR)
    .filter((name) => {
      try {
        return statSync(path.join(TARGET_DIR, name)).isFile();
      } catch {
        return false;
      }
    })
    .filter((name) => isManagedName(name, whitelistSet) && !whitelistSet.has(name))
    .sort();
}

function runSync() {
  ensureTargetDir();
  const whitelist = getWhitelist();
  const whitelistSet = new Set(whitelist);
  let copied = 0;
  let unchanged = 0;

  for (const name of whitelist) {
    const { state } = compareState(name, whitelistSet);
    if (state === 'same') {
      unchanged += 1;
      console.log(`[sync]   ${name}  unchanged`);
    } else {
      copyFileSync(path.join(SOURCE_DIR, name), path.join(TARGET_DIR, name));
      copied += 1;
      console.log(`[sync]   ${name}  ${state === 'missing' ? 'created' : 'updated'}`);
    }
  }

  const stale = listStaleFiles(whitelistSet);
  for (const name of stale) {
    unlinkSync(path.join(TARGET_DIR, name));
    console.log(`[clean]  ${name}  removed(源中已不存在)`);
  }

  console.log(
    `sync-config: 同步完成 — copied=${copied}, unchanged=${unchanged}, removed=${stale.length} ` +
      `(${path.relative(ROOT, SOURCE_DIR)} -> ${path.relative(ROOT, TARGET_DIR)})`,
  );
}

function runCheck() {
  const whitelist = getWhitelist();
  const whitelistSet = new Set(whitelist);
  const problems = [];

  for (const name of whitelist) {
    const { state, sourceBuf, targetBuf } = compareState(name, whitelistSet);
    if (state === 'same') {
      console.log(`[check]  OK       ${name}`);
    } else if (state === 'missing') {
      problems.push(name);
      console.log(`[check]  MISSING  ${name}  (public 侧缺失, 源 sha256/${sha12(sourceBuf)})`);
    } else {
      problems.push(name);
      console.log(
        `[check]  DIFF     ${name}  源 sha256/${sha12(sourceBuf)}(${sourceBuf.length}B) ` +
          `!= public sha256/${sha12(targetBuf)}(${targetBuf.length}B)`,
      );
    }
  }

  const stale = listStaleFiles(whitelistSet);
  for (const name of stale) {
    problems.push(name);
    console.log(`[check]  STALE    ${name}  (public 侧多余受管文件, 源中已不存在)`);
  }

  if (problems.length > 0) {
    console.error(
      `sync-config --check: ${problems.length} 个差异, 请运行 "node scripts/sync-config.mjs" 同步`,
    );
    process.exit(1);
  }
  console.log(`sync-config --check: 配置一致(${whitelist.length} 个受管文件), 退出 0`);
}

function buildScenarios(whitelist) {
  const scenarios = [];
  for (const name of whitelist) {
    if (!/^scenario_.+\.json$/.test(name)) continue;
    const data = JSON.parse(readFileSync(path.join(SOURCE_DIR, name), 'utf8'));
    const initState = data.initState ?? {};
    const deviceIds = new Set();
    for (const group of ['breakers', 'switches', 'ats']) {
      const entries = initState[group];
      if (entries && typeof entries === 'object' && !Array.isArray(entries)) {
        for (const id of Object.keys(entries)) deviceIds.add(id);
      }
    }
    scenarios.push({
      id: data.id ?? name.replace(/\.json$/, ''),
      name: data.name ?? '',
      version: data.version ?? '',
      file: name,
      objectiveCount: Array.isArray(data.objectives) ? data.objectives.length : 0,
      deviceIds: [...deviceIds].sort(),
    });
  }
  return scenarios;
}

function runManifest() {
  const whitelist = getWhitelist();
  const kernelPkg = JSON.parse(readFileSync(path.join(ROOT, 'sim-core', 'package.json'), 'utf8'));

  let configVersion = null;
  if (whitelist.includes(TOPOLOGY_FILE)) {
    configVersion = JSON.parse(readFileSync(path.join(SOURCE_DIR, TOPOLOGY_FILE), 'utf8')).version ?? null;
  } else {
    console.error(`[manifest] 警告: 源中缺少 ${TOPOLOGY_FILE}, configVersion 置空`);
  }

  // files 摘要描述前端实际载荷: public 侧已有则按 public 内容, 否则按源内容。
  ensureTargetDir();
  const files = whitelist.map((name) => {
    const targetPath = path.join(TARGET_DIR, name);
    const buf = existsSync(targetPath) ? readFileSync(targetPath) : readFileSync(path.join(SOURCE_DIR, name));
    return { file: name, sha256: sha12(buf) };
  });

  const scenarios = buildScenarios(whitelist);
  const manifest = {
    generatedAt: new Date().toISOString(),
    kernelVersion: kernelPkg.version ?? null,
    configVersion,
    files,
    scenarios,
  };

  const manifestPath = path.join(TARGET_DIR, 'manifest.json');
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(
    `[manifest] 写入 ${path.relative(ROOT, manifestPath)} — scenarios=${scenarios.length}, files=${files.length}, ` +
      `kernelVersion=${manifest.kernelVersion}, configVersion=${manifest.configVersion}`,
  );
}

try {
  if (MODE === 'sync') runSync();
  else if (MODE === 'check') runCheck();
  else runManifest();
} catch (err) {
  die(`${err?.message ?? err}`);
}
