import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { createHash } from 'crypto';
import * as ts from 'typescript';
import { validateConfigBundle, validateFivePreventionConfig } from '../config/validate';
import { ConfigLoader } from '../config/ConfigLoader';
import { adaptConfigProvider, configDigest } from '../config/ConfigProvider';

const ROOT = path.resolve(__dirname, '../../..');
const SOURCE = path.join(ROOT, 'sim-core/config-data');
const read = (file: string) => JSON.parse(fs.readFileSync(path.join(SOURCE, file), 'utf8'));

function enabledScenario(config = read('five-prevention.json'), selected = config.devices.map((d: any) => d.id)) {
  const scenario = read('scenario_S1_T1_to_T2.json');
  const deviceIds = new Set(selected);
  const ids = (name: string) => config[name].filter((d: any) => deviceIds.has(d.deviceId));
  scenario.id = 'WF_CONFIGURATION_FIXTURE'; scenario.aliases = [];
  const record = (values: any[], state: (value: any) => object) => Object.fromEntries(values.map(value => [value.id, { id: value.id, revision: 0, ...state(value) }]));
  scenario.fivePrevention = { enabled: true, deviceIds: selected, regionIds: config.devices.filter((d: any) => deviceIds.has(d.id)).flatMap((d: any) => d.regionIds), permitMode: 'FREE',
    initialState: {
      isolationDevices: record(ids('isolationDevices'), () => ({ position: 'OPEN', auxiliaryPosition: 'OPEN', jammed: false })),
      earthingDevices: record(ids('earthingDevices'), () => ({ position: 'OPEN', auxiliaryPosition: 'OPEN', handle:'STOWED', handleOwnerId:null, jammed:false })),
      compartments: record(ids('compartments'), () => ({ door: 'CLOSED', locked: true, occupantIds: [] })),
      keys: record(config.keys, key => ({ location: key.initialLocation, position: key.initialLocation === 'OPERATOR' ? 'RELEASED' : 'LOCKED', lost: false })),
      voltageTools: record(config.voltageTools, () => ({ condition: 'SERVICEABLE', ownerId: null, regionId: null, preCheck: 'NOT_DONE', postCheck: 'NOT_DONE' })),
      portableEarths: record(config.portableEarths, kit => ({ groundEnd: 'DISCONNECTED', conductors: Object.fromEntries(kit.phases.map((phase: string) => [phase, { state: 'DISCONNECTED' }])), ownerId: null, workId: null })),
    } };
  return scenario;
}
const check = (config: unknown, scenarios: any[] = []) => validateFivePreventionConfig(config, read('topology.v2.json'), { scenarios, operationEvidence: read('device-operation-evidence.json') });

/** Fetch text/json expose the same exact bytes and a real manifest, without opening a browser. */
function browserFixture(extraScenario?: any) {
  const directory = path.join(ROOT, 'frontend/public/data');
  const catalog = JSON.parse(fs.readFileSync(path.join(directory, 'manifest.json'), 'utf8'));
  const payloads = new Map<string, string>();
  for (const entry of catalog.files) {
    const source = fs.readFileSync(path.join(SOURCE, entry.file), 'utf8');
    payloads.set(entry.file, source); entry.sha256 = createHash('sha256').update(source).digest('hex').slice(0, 12);
  }
  if (extraScenario) {
    const file = 'scenario_WF_CONFIG_FIXTURE.json', source = JSON.stringify(extraScenario);
    payloads.set(file, source); catalog.files.push({ file, sha256: createHash('sha256').update(source).digest('hex').slice(0, 12) });
    catalog.scenarios.push({ id: extraScenario.id, name: extraScenario.name, version: extraScenario.version, file, aliases: [], description: extraScenario.description, difficulty: extraScenario.difficulty, modeOptions: extraScenario.modeOptions, source: extraScenario.source ?? '虚拟五防配置装配测试；不作为现场操作票', objectiveCount: extraScenario.objectives.length });
  }
  const fetchShim = async (url: string) => {
    const name = url.replace(/^\/data\//, '');
    const source = name === 'manifest.json' ? JSON.stringify(catalog) : payloads.get(name);
    return { ok: source !== undefined, status: source === undefined ? 404 : 200, text: async () => source!, json: async () => JSON.parse(source!) };
  };
  const modules = new Map<string, any>();
  const load = (file: string): any => {
    if (modules.has(file)) return modules.get(file).exports;
    const module = { exports: {} }; modules.set(file, module);
    const compiled = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const requireLocal = (name: string) => name === 'lv-switchgear-sim-core' ? require('../browser') : load(path.resolve(path.dirname(file), name + '.ts'));
    new Function('fetch', 'require', 'module', 'exports', compiled)(fetchShim, requireLocal, module, module.exports);
    return module.exports;
  };
  return { ...load(path.join(ROOT, 'frontend/src/bridge/configProvider.ts')), payloads, catalog };
}

describe('WF03 / WF04 configuration package', () => {
  test('sync transports five-prevention from its typed source entry, verifies hash drift and stays deterministic', () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'five-prevention-sync-'));
    try {
      fs.mkdirSync(path.join(temp, 'scripts'), { recursive: true });
      fs.mkdirSync(path.join(temp, 'sim-core'), { recursive: true });
      fs.cpSync(SOURCE, path.join(temp, 'sim-core/config-data'), { recursive: true });
      fs.copyFileSync(path.join(ROOT, 'scripts/sync-config.mjs'), path.join(temp, 'scripts/sync-config.mjs'));
      fs.copyFileSync(path.join(ROOT, 'scripts/diagnostic-public-families.json'), path.join(temp, 'scripts/diagnostic-public-families.json'));
      fs.copyFileSync(path.join(ROOT, 'sim-core/package.json'), path.join(temp, 'sim-core/package.json'));
      const source = path.join(temp, 'sim-core/config-data');
      const manifest = read('manifest.json');
      if (!manifest.contents.some((entry: { file: string }) => entry.file === 'five-prevention.json')) manifest.contents.push({ file: 'five-prevention.json', type: 'five_prevention' });
      fs.writeFileSync(path.join(source, 'manifest.json'), JSON.stringify(manifest));
      // Transport fixture deliberately tests bytes/catalogue only; domain tests use the real package below.
      fs.writeFileSync(path.join(source, 'five-prevention.json'), JSON.stringify({ schemaVersion: 1, version: 'transport-fixture' }));
      const sync = (...args: string[]) => spawnSync(process.execPath, [path.join(temp, 'scripts/sync-config.mjs'), ...args], { cwd: temp, encoding: 'utf8' });
      expect(sync().status).toBe(0);
      const generated = path.join(temp, 'frontend/public/data');
      expect(fs.readFileSync(path.join(generated, 'five-prevention.json'), 'utf8')).toBe(fs.readFileSync(path.join(source, 'five-prevention.json'), 'utf8'));
      const before = fs.readFileSync(path.join(generated, 'manifest.json'), 'utf8');
      expect(JSON.parse(before).files.some((entry: { file: string; sha256: string }) => entry.file === 'five-prevention.json' && /^[a-f0-9]{12}$/.test(entry.sha256))).toBe(true);
      expect(sync().status).toBe(0);
      expect(fs.readFileSync(path.join(generated, 'manifest.json'), 'utf8')).toBe(before);
      expect(sync('--check').status).toBe(0);
      fs.appendFileSync(path.join(generated, 'five-prevention.json'), '\n');
      expect(sync('--check').status).toBe(1);
    } finally { fs.rmSync(temp, { recursive: true, force: true }); }
  });
  test('three independently named teaching profiles assemble with explicit virtual downstream nodes and no LV profile changes', () => {
    const config = read('five-prevention.json');
    expect(config.profiles.map((p: any) => p.kind).sort()).toEqual(['VIRTUAL_FIXED','VIRTUAL_RING','VIRTUAL_TRUCK']);
    expect(check(config, [enabledScenario(config)])).toEqual([]);
    const remap = new Map<string, string>();
    for (const values of Object.values(config)) if (Array.isArray(values)) for (const value of values) if (value?.id) remap.set(value.id, `arbitrary-${remap.size + 1}`);
    const rename = (value: any): any => typeof value === 'string' ? remap.get(value) ?? value : Array.isArray(value) ? value.map(rename) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, child]) => [key, rename(child)])) : value;
    const renamed = rename(config);
    expect(check(renamed, [enabledScenario(renamed)])).toEqual([]);
    expect(read('device-profiles.json').behaviors.every((profile: any) => !profile.kind.startsWith('VIRTUAL_'))).toBe(true);
    for (const point of config.voltageTestPoints) expect(config.virtualNodes.some((node: any) => config.terminals.some((terminal: any) => point.terminalIds.includes(terminal.id) && terminal.nodeId === node.id))).toBe(true);
  });
  test.each([
    ['duplicate identifiers', (c: any) => c.regions.push({ ...c.regions[0] }), '重复ID'],
    ['cross domain terminal', (c: any) => c.terminals[0].voltageDomainId = 'UNDECLARED_DOMAIN', '.voltageDomainId'],
    ['unknown capability', (c: any) => c.profiles[0].capabilities.forceUnlock = true, '.capabilities.forceUnlock'],
    ['fixed cabinet racking', (c: any) => c.profiles.find((p: any) => p.kind === 'VIRTUAL_FIXED').capabilities.rackable = true, '不能继承抽架'],
    ['no earth-switch capability', (c: any) => c.profiles[0].capabilities.earthingSwitch = false, '地刀能力'],
    ['wrong door compartment', (c: any) => c.doors[0].compartmentId = 'missing-compartment', '.compartmentId'],
    ['missing phase coverage', (c: any) => c.voltageTestPoints[0].phases.pop(), '未覆盖规定相别'],
    ['unsafe observation default', (c: any) => c.voltageTestPoints[0].defaultObservation = 'DEAD', '.defaultObservation'],
    ['unknown virtual node', (c: any) => c.virtualNodes[0].id = 'renamed-without-terminal-reference', '.nodeId'],
    ['looped rule prerequisites', (c: any) => { c.rules[0].requiresRuleIds = [c.rules[1].id]; c.rules[1].requiresRuleIds = [c.rules[0].id]; }, '闭锁依赖环'],
    ['contradictory rule predicates', (c: any) => c.rules[0].conditions = [{ targetId:c.isolationDevices[0].id, field:'position', equals:'OPEN' },{ targetId:c.isolationDevices[0].id, field:'position', equals:'CLOSED' }], '矛盾条件'],
    ['impossible predicate', (c: any) => c.rules[0].conditions = [{ targetId:c.isolationDevices[0].id, field:'position', equals:'SAFE_BY_DEFAULT' }], '无法满足'],
    ['key inventory is not reachable', (c: any) => c.keys[0].initialLocation = c.keyExchanges[0].id, '无可达释放路径'],
    ['exchange is not a valid key lock', (c: any) => c.keys[0].lockIds = c.keys[0].lockIds.filter((id: string) => id !== c.keyExchanges[0].id), '未声明适用于此交换箱锁位'],
    ['missing exchange stock', (c: any) => c.keyExchanges[0].releasedKeyIds = ['missing-key'], '未知引用'],
    ['invented evidence rule', (c: any) => c.rules[0].basis.evidenceRuleId = 'not-a-reference', '.evidenceRuleId'],
    ['unsafe ground removal order', (c: any) => c.portableEarths[0].conductorsFirstOnRemoval = false, '先拆导体端'],
    ['malformed nested arrays', (c: any) => { c.regions[0].terminalIds = {}; c.earthingDevices[0].earthingPointIds = null; }, '必须是引用数组'],
  ] as Array<[string, (config: any) => void, string]>)('%s rejects with file/field diagnostics', (_name, change, expected) => {
    const config = read('five-prevention.json'); change(config);
    const errors = check(config);
    expect(errors.join('\n')).toContain('five-prevention.json'); expect(errors.join('\n')).toContain(expected);
  });
  test('enabled scopes require complete explicit state, inventory and tested phases; missing definitions reject', () => {
    const config = read('five-prevention.json'), scenario = enabledScenario(config);
    delete scenario.fivePrevention.initialState.isolationDevices[config.isolationDevices[0].id];
    delete scenario.fivePrevention.initialState.portableEarths[config.portableEarths[0].id].conductors.L3;
    scenario.fivePrevention.initialState.voltageTools[config.voltageTools[0].id].preCheck = 'PASSED';
    scenario.fivePrevention.initialState.voltageTests = { fabricated: { status:'VALID' } };
    const errors = check(config, [scenario]).join('\n');
    expect(errors).toContain('不能默认为安全'); expect(errors).toContain('conductors.L3'); expect(errors).toContain('不能预置验电合格'); expect(errors).toContain('不能预置自检合格');
    expect(validateConfigBundle({ topology: read('topology.v2.json'), scenarios: [enabledScenario()] }).join('\n')).toContain('明确启用却缺少five-prevention.json');
  });
  test('Node and browser enabled bundles carry identical safety digest; disabled five old courses keep the original digest', async () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-node-provider-'));
    try {
      const source = path.join(temp, 'sim-core/config-data');
      fs.mkdirSync(path.dirname(source), { recursive: true });
      fs.cpSync(SOURCE, source, { recursive: true });
      fs.symlinkSync(path.join(ROOT, '设计资料'), path.join(temp, '设计资料'), 'dir');
      fs.symlinkSync(path.join(ROOT, 'docs'), path.join(temp, 'docs'), 'dir');
      const scenario = enabledScenario();
      fs.writeFileSync(path.join(source, 'scenario_WF_CONFIG_FIXTURE.json'), JSON.stringify(scenario));
      const loader = new ConfigLoader(source), api = browserFixture(scenario), browser = await api.BrowserConfigProvider.create();
      const nodeBundle = loader.loadBundle(scenario.id), browserBundle = await browser.preloadScenario(scenario.id);
      expect(nodeBundle.fivePrevention).toBeDefined(); expect(configDigest(nodeBundle)).toBe(configDigest(browserBundle));
      const changed = structuredClone(nodeBundle); changed.fivePrevention!.voltageTools[0].evidenceValidityMs++;
      expect(configDigest(changed)).not.toBe(configDigest(nodeBundle));
      for (const id of loader.getAvailableScenarioIds().filter(id => /^S[1-5]_/.test(id))) {
        const node = loader.loadBundle(id), web = await browser.preloadScenario(id);
        const original = { topology:loader.loadTopology(), rules:loader.loadRules(), scenario:loader.loadScenario(id), deviceProfiles:loader.loadDeviceProfiles() ?? undefined, serviceMap:loader.loadServiceMap() ?? undefined };
        expect(node.fivePrevention).toBeUndefined(); expect(configDigest(node)).toBe(configDigest(original)); expect(configDigest(web)).toBe(configDigest(original));
      }
      expect(adaptConfigProvider(loader).loadBundle(scenario.id).fivePrevention).toBeDefined();
    } finally { fs.rmSync(temp, { recursive: true, force: true }); }
  });
  test('damaged optional definitions never silently disable safety and invalid refresh preserves the verified bundle', async () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-bad-optional-'));
    try {
      fs.writeFileSync(path.join(temp, 'five-prevention.json'), '{');
      expect(() => new ConfigLoader(temp).loadFivePrevention()).toThrow('five-prevention.json 解析失败');
      fs.unlinkSync(path.join(temp, 'five-prevention.json')); expect(new ConfigLoader(temp).loadFivePrevention()).toBeNull();
    } finally { fs.rmSync(temp, { recursive: true, force: true }); }
    const scenario = enabledScenario(), api = browserFixture(scenario), provider = await api.BrowserConfigProvider.create();
    const good = await provider.preloadScenario(scenario.id), bad = structuredClone(scenario);
    bad.fivePrevention.initialState = {};
    const file = 'scenario_WF_CONFIG_FIXTURE.json', source = JSON.stringify(bad);
    api.payloads.set(file, source); provider.catalog.files.find((entry: any) => entry.file === file).sha256 = createHash('sha256').update(source).digest('hex').slice(0, 12);
    await expect(provider.preloadScenario(scenario.id)).rejects.toThrow('initialState');
    expect(provider.loadBundle(scenario.id)).toEqual(good);
    api.payloads.set(file, source + ' ');
    await expect(provider.preloadScenario(scenario.id)).rejects.toThrow('摘要不匹配');
    expect(provider.loadBundle(scenario.id)).toEqual(good);
  });

});
