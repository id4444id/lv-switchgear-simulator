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
const PUBLIC_FAMILIES=JSON.parse(readFileSync(path.join(ROOT,'scripts','diagnostic-public-families.json'),'utf8'));


// 不参与前端同步的文件: manifest.json 是源侧场景目录(I1-05 另行处理);
// 负荷、备用和减载目录由内核与前端共同消费。
const NON_SYNC = new Set([
  'manifest.json',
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
  const manifestPath = path.join(TARGET_DIR, 'manifest.json');
  let actual;
  try {
    const { generatedAt: _generatedAt, ...content } = JSON.parse(readFileSync(manifestPath, 'utf8'));
    actual = content;
  } catch {
    die('manifest 缺失或损坏，请运行 "node scripts/sync-config.mjs"');
  }
  const expected=buildManifest();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    die('manifest 场景元数据或摘要已过期，请运行 "node scripts/sync-config.mjs"');
  }
  if(!existsSync(path.join(TARGET_DIR,'course-catalog.json')) || readFileSync(path.join(TARGET_DIR,'course-catalog.json'),'utf8')!==`${JSON.stringify(buildPublicCatalog(expected),null,2)}\n`)die('公开课程目录已过期，请同步配置');
  console.log(`sync-config --check: 配置一致(${whitelist.length} 个受管文件), 退出 0`);
}

function validateSourceCatalog() {
  const sourceManifest = JSON.parse(readFileSync(path.join(SOURCE_DIR, 'manifest.json'), 'utf8'));
  if (sourceManifest.schemaVersion !== 1 || !Array.isArray(sourceManifest.contents)) die('manifest.json.schemaVersion/contents 非法');
  const catalog = new Map();
  const allowedTypes = new Set(['topology','rules','loads','redundancy','optional_shedding','scenario','device_profiles','operation_evidence','service_map','five_prevention','diagnostic_catalog','diagnostic_evidence','measurement_points','teaching_model','case_materials']);
  for (const [index, item] of sourceManifest.contents.entries()) {
    if (!item || typeof item.file !== 'string' || path.basename(item.file) !== item.file || !allowedTypes.has(item.type)) die(`manifest.json.contents[${index}] 非法目录项`);
    if (catalog.has(item.file)) die(`manifest.json.contents[${index}].file 重复 ${item.file}`);
    if (!existsSync(path.join(SOURCE_DIR, item.file))) die(`manifest.json.contents[${index}].file 缺失资源 ${item.file}`);
    if (item.file.startsWith('scenario_') !== (item.type === 'scenario')) die(`manifest.json.contents[${index}].type 与场景文件不符`);
    // Every source must parse before synchronization can overwrite generated data.
    JSON.parse(readFileSync(path.join(SOURCE_DIR, item.file), 'utf8'));
    catalog.set(item.file, item.type);
  }
  for (const name of readdirSync(SOURCE_DIR).filter(name => name.endsWith('.json') && name !== 'manifest.json')) if (!catalog.has(name)) die(`manifest.json.contents 未登记配置 ${name}`);
  return catalog;
}

function buildScenarios(whitelist) {
  const scenarios = [];
  const ids = new Set();
  for (const name of whitelist) {
    if (!/^scenario_.+\.json$/.test(name)) continue;
    const data = JSON.parse(readFileSync(path.join(SOURCE_DIR, name), 'utf8'));
    if (typeof data.id !== 'string' || !data.id.trim() || ids.has(data.id)) die(`${name}.id 缺失或重复: ${data.id}`);
    ids.add(data.id);
    if (typeof data.name !== 'string' || !data.name.trim()) die(`${name}.name 缺失`);
    const initState = data.initState ?? {};
    const deviceIds = new Set();
    for (const group of ['breakers', 'switches', 'ats']) {
      const entries = initState[group];
      if (entries && typeof entries === 'object' && !Array.isArray(entries)) {
        for (const id of Object.keys(entries)) deviceIds.add(id);
      }
    }
    const familyId=data.id?.match(/^(DX[0-9]+|CA[0-9]+)(?:_|$)/)?.[1],publicFamily=PUBLIC_FAMILIES[familyId];
    scenarios.push({
      id: data.id ?? name.replace(/\.json$/, ''),
      name: publicFamily ? `${familyId} ${publicFamily.title}` : data.displayName ?? data.name ?? '',
      version: data.version ?? '',
      file: name,
      aliases: [...(data.aliases ?? []), ...(/^(DX|CA)/.test(data.id??'') ? [`course-${sha12(Buffer.from(data.id))}`] : [])],
      publicId: /^(DX|CA)/.test(data.id??'') ? `course-${sha12(Buffer.from(data.id))}` : data.id,
      family: data.family ?? data.id?.match(/^(DX[0-9]+|CA[0-9]+)/)?.[1] ?? data.id,
      courseStepCount: data.course?.steps?.length ?? 0,
      prerequisites: publicFamily?.prerequisites ?? [],
      objectiveCount: Array.isArray(data.objectives) ? data.objectives.length : 0,
      deviceIds: [...deviceIds].sort(),
      modeOptions: data.modeOptions ?? { demo: true, practice: true, exam: true },
      difficulty: publicFamily?.level ?? data.difficulty ?? null,
      description: publicFamily?.symptom ?? data.description ?? '',
      source: publicFamily ? '明确虚拟教学课程；资料依据与现场待核条件在课程内分别说明' : data.source ?? 'teaching',

    });
  }
  const names = new Set(scenarios.map(scenario => scenario.id));
  for (const scenario of scenarios) {
    if (!Array.isArray(scenario.aliases)) die(`${scenario.file}.aliases 必须是数组`);
    for (const alias of scenario.aliases) {
      if (typeof alias !== 'string' || !alias.trim() || names.has(alias)) die(`${scenario.file}.aliases 重复或非法别名 ${alias}`);
      names.add(alias);
    }
    if (!Number.isInteger(scenario.difficulty) || scenario.difficulty < 1 || scenario.difficulty > 5) die(`${scenario.file}.difficulty 必须是1至5整数`);
    if (typeof scenario.description !== 'string' || !scenario.description.trim()) die(`${scenario.file}.description 缺少课程说明`);
    if (!scenario.modeOptions || ['demo','practice','exam'].some(mode => typeof scenario.modeOptions[mode] !== 'boolean')) die(`${scenario.file}.modeOptions 非法模式能力`);
  }
  return scenarios;
}

function buildManifest() {
  validateSourceCatalog();
  const whitelist = getWhitelist();
  const kernelPkg = JSON.parse(readFileSync(path.join(ROOT, 'sim-core', 'package.json'), 'utf8'));

  let configVersion = null;
  if (whitelist.includes(TOPOLOGY_FILE)) {
    configVersion = JSON.parse(readFileSync(path.join(SOURCE_DIR, TOPOLOGY_FILE), 'utf8')).version ?? null;
  } else {
    console.error(`[manifest] 警告: 源中缺少 ${TOPOLOGY_FILE}, configVersion 置空`);
  }

  // 摘要固定来自权威源；--check 另行确认前端载荷与源一致。
  const files = whitelist.map((name) => {
    const buf = readFileSync(path.join(SOURCE_DIR, name));
    return { file: name, sha256: sha12(buf) };
  });

  const scenarios = buildScenarios(whitelist);
  // Public catalog carries symptom names and mode availability; root-cause definitions remain separate local-engine files.
  // All top-level JSON is downloaded locally; this separation is a consumption boundary, not confidentiality.
  for (const entry of scenarios) {
    const scenario = JSON.parse(readFileSync(path.join(SOURCE_DIR, entry.file), 'utf8'));
    if (scenario.diagnostics?.enabled !== true) continue;
    for (const file of ['diagnostic-catalog.json','diagnostic-evidence.json','measurement-points.json']) if (!whitelist.includes(file)) die(`${entry.file}.diagnostics: 缺少配置 ${file}`);
    const catalog = JSON.parse(readFileSync(path.join(SOURCE_DIR, 'diagnostic-catalog.json'), 'utf8'));
    const template = catalog.templates?.find(item => item.id === scenario.diagnostics.templateId);
    if (!template || template.scenarioId !== scenario.id) die(`${entry.file}.diagnostics.templateId: 未知或场景不匹配`);
    if (template.assessmentReady !== true && entry.modeOptions.exam) die(`${entry.file}.modeOptions.exam: 未验诊断课程不能开放考试`);
  }
  return {
    kernelVersion: kernelPkg.version ?? null,
    configVersion,
    files,
    scenarios,
  };
}

function buildPublicCatalog(manifest){
  return {kind:'PUBLIC_COURSE_CATALOG',schemaVersion:1,kernelVersion:manifest.kernelVersion,configVersion:manifest.configVersion,
    scenarios:manifest.scenarios.map(({id,file,aliases,deviceIds,...metadata})=>({...metadata,id:metadata.publicId??id}))};
}

function runManifest() {
  ensureTargetDir();
  const content = buildManifest();
  const publicPath=path.join(TARGET_DIR,'course-catalog.json'),publicContent=`${JSON.stringify(buildPublicCatalog(content),null,2)}\n`;
  if(!existsSync(publicPath)||readFileSync(publicPath,'utf8')!==publicContent)writeFileSync(publicPath,publicContent);
  const manifestPath = path.join(TARGET_DIR, 'manifest.json');
  if (existsSync(manifestPath)) {
    try {
      const { generatedAt: _generatedAt, ...previous } = JSON.parse(readFileSync(manifestPath, 'utf8'));
      if (JSON.stringify(previous) === JSON.stringify(content)) {
        console.log('[manifest] unchanged');
        return;
      }
    } catch { /* 损坏清单从权威源重建 */ }
  }
  const manifest = { generatedAt: new Date().toISOString(), ...content };
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(
    `[manifest] 写入 ${path.relative(ROOT, manifestPath)} — scenarios=${manifest.scenarios.length}, files=${manifest.files.length}, ` +
      `kernelVersion=${manifest.kernelVersion}, configVersion=${manifest.configVersion}`,
  );
}

try {
  validateSourceCatalog();
  buildScenarios(getWhitelist());
  if (MODE === 'check') runCheck();
  else { runSync(); runManifest(); }
} catch (err) {
  die(`${err?.message ?? err}`);
}
