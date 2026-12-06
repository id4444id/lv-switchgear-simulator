import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync, spawnSync } from 'child_process';
import { ConfigLoader } from '../config/ConfigLoader';
import { validateConfigBundle, validateDeviceProfiles, validateOperationEvidence, ConfigBundleValidationInput } from '../config/validate';
import { Scenario } from '../types';

const ROOT = path.resolve(__dirname, '../../..');
const SOURCE = path.join(ROOT, 'sim-core/config-data');
const read = (name: string) => JSON.parse(fs.readFileSync(path.join(SOURCE, name), 'utf8'));
function bundle(): ConfigBundleValidationInput {
  return {caseMaterialsById:Object.fromEntries(fs.readdirSync(SOURCE).filter(name=>/^case_[A-Z0-9]+_materials\.json$/.test(name)).map(name=>{const material=read(name);return [material.id,material];})),teachingMeasurements:read('teaching-measurements.json'), diagnostics: { catalog: read('diagnostic-catalog.json'), evidence: read('diagnostic-evidence.json'), measurement: read('measurement-points.json') }, topology: read('topology.v2.json'), deviceProfiles: read('device-profiles.json'),
    scenarios: fs.readdirSync(SOURCE).filter(name => /^scenario_.+\.json$/.test(name)).map(read),
    serviceMap: read('service-map.json'), fivePrevention: read('five-prevention.json'), operationEvidence: read('device-operation-evidence.json'),
    layout: JSON.parse(fs.readFileSync(path.join(ROOT, 'frontend/src/config/quadrantLayout.json'), 'utf8')) };
}

describe('E-05 configuration assembly boundary', () => {
  test('current five-course bundle and documented display-only cabinets remain valid', () => {
    expect(validateConfigBundle(bundle())).toEqual([]);
    const loader = new ConfigLoader(SOURCE);
    expect(loader.loadAllScenarios().filter(scenario => /^S[1-5]_/.test(scenario.id))).toHaveLength(5);
    expect(loader.getAvailableScenarioIds().filter(id => /^S[1-5]_/.test(id))).toHaveLength(5);
    expect(loader.loadScenario('S3_ATS_BACKFEED_BUS3').id).toBe('S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3');
  });
  test('effective instance overrides are validated after inheritance and attachment replacement', () => {
    const config = read('device-profiles.json');
    config.instances[0].overrides = { capabilities: { electricRecharge: true }, attachments: [] };
    expect(validateDeviceProfiles(config).join('\n')).toMatch(/instances.*overrides.*能力矛盾/);
    config.instances[0].overrides = { parameters: { electricRechargeMs: Infinity }, visual: { helpVariant: 'ats' } };
    expect(validateDeviceProfiles(config).join('\n')).toMatch(/parameters.electricRechargeMs/);
    expect(validateDeviceProfiles(config).join('\n')).toMatch(/visual.helpVariant/);
    config.instances[0].overrides = { capabilities: { manualCharge: false }, parameters: { note: 'explicit teaching variant' } };
    expect(validateDeviceProfiles(config)).toEqual([]);
  });
  test('field evidence validates source locator, confirmation, conditions and attachment evidence', () => {
    const config = read('device-profiles.json');
    config.behaviors[0].evidence.bad = { source: 'document', documentId: 'missing-document', page: -1, range: [10, 5], confirmation: 'confirmed', verified: false, conditions: [42] };
    config.behaviors[0].attachments = [{ id: 'test', installed: true, evidence: { source: 'teaching', quote: 'teaching', page: 1, verified: false } }];
    const errors = validateDeviceProfiles(config, { operationEvidence: read('device-operation-evidence.json') }).join('\n');
    for (const field of ['documentId', '.page', '.range', '.confirmation', '.conditions', '.attachments']) expect(errors).toContain(field);
  });
  test('visual operation families and assets must resolve to evidence/resource indexes', () => {
    const config = read('device-profiles.json');
    config.behaviors[0].visual.operationEvidenceId = 'unknown-family';
    config.behaviors[0].visual.assetId = 'missing-asset';
    const errors = validateDeviceProfiles(config, { operationEvidence: read('device-operation-evidence.json'), assetIds: new Set() }).join('\n');
    expect(errors).toContain('operationEvidenceId'); expect(errors).toContain('assetId');
    const evidence = read('device-operation-evidence.json');
    evidence.operations[0].photoRegionIds.push('unknown-region');
    expect(validateOperationEvidence(evidence, new Set()).join('\n')).toContain('缺失资源');
    expect(validateOperationEvidence(evidence).join('\n')).toContain('未知照片区域');
  });
  test('reports topology, instance, service, layout and course cross-file reference locations', () => {
    const input = bundle();
    input.topology.edges[0].to = 'missing-node';
    input.deviceProfiles!.instances[0].id = 'missing-device';
    (input.serviceMap as { branches: Array<{ busId: string }> }).branches[0].busId = 'missing-bus';
    const errors = validateConfigBundle(input).join('\n');
    expect(errors).toContain('topology.v2.json.edges[0].to');
    expect(errors).toContain('device-profiles.json.instances[0].id');
    expect(errors).toContain('service-map.json.branches[0].busId');
  });
  test('duplicate ids, procedure dependency cycles and invalid parameters reject before training', () => {
    const input = bundle();
    const scenario = input.scenarios!.find(s=>s.id==='S1_T1_MAINT_TO_T2')!;
    const steps = scenario.procedure!.steps;
    steps[0].requiresStepIds = [steps[1].id]; steps[1].requiresStepIds = [steps[0].id];
    scenario.parameters = { delay: -1 };
    input.topology.devices.push({ ...input.topology.devices[0] });
    const errors = validateConfigBundle(input).join('\n');
    expect(errors).toContain('依赖环'); expect(errors).toContain('parameters.delay'); expect(errors).toContain('重复ID');
  });
  test('new course with unique id needs no hardcoded loader/catalog mapping', () => {
    const input = bundle();
    const extra: Scenario = JSON.parse(JSON.stringify(input.scenarios!.find(scenario => scenario.id === 'S1_T1_MAINT_TO_T2')));
    extra.id = 'S6_ADDED_BY_CONFIGURATION'; input.scenarios!.push(extra);
    expect(validateConfigBundle(input)).toEqual([]);
  });
  test('WF4 declared grid and cooldown triggers assemble with their procedure and delayed-event consumers', () => {
    const input = bundle();
    const scenario = input.scenarios!.find(item => item.id === 'WF4_BACKFEED')!;
    const cooldown = scenario.events.find(event => event.id === 'WF4_COOLDOWN_BEGIN')!;
    expect(cooldown).toMatchObject({ type: 'EXTERNAL_TRIGGER', triggerName: 'WF4_COOLDOWN' });
    expect(scenario.events.find(event => event.id === 'WF4_GEN_STOP')).toMatchObject({ startOnTrigger: cooldown.triggerName });
    expect(scenario.procedure!.steps.some(step => step.onAcceptedTrigger === cooldown.triggerName)).toBe(true);
    expect(validateConfigBundle(input)).toEqual([]);
  });
  test('missing cooldown declaration rejects both consumers before the course can wait forever', () => {
    const input = bundle();
    const scenario = input.scenarios!.find(item => item.id === 'WF4_BACKFEED')!;
    scenario.events = scenario.events.filter(event => event.id !== 'WF4_COOLDOWN_BEGIN');
    const errors = validateConfigBundle(input).join('\n');
    expect(errors).toMatch(/procedure\.steps\[WF4_SHUTDOWN_READY\].*onAcceptedTrigger.*WF4_COOLDOWN/);
    expect(errors).toMatch(/events\[WF4_GEN_STOP\].*startOnTrigger.*WF4_COOLDOWN/);
  });
  test('a trigger consumer must reference the declared trigger name, not its event id', () => {
    const input = bundle();
    const scenario = input.scenarios!.find(item => item.id === 'WF4_BACKFEED')!;
    scenario.events.find(event => event.id === 'WF4_GEN_STOP')!.startOnTrigger = 'WF4_COOLDOWN_BEGIN';
    const errors = validateConfigBundle(input).join('\n');
    expect(errors).toMatch(/events\[WF4_GEN_STOP\].*startOnTrigger.*WF4_COOLDOWN_BEGIN/);
    expect(errors).not.toContain('onAcceptedTrigger "WF4_COOLDOWN" 未定义');
  });
  test('damaged optional data and damaged or duplicate courses are errors, not empty successes', () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lv-config-invalid-'));
    try {
      const loader = new ConfigLoader(temp);
      expect(loader.loadServiceMap()).toBeNull();
      fs.writeFileSync(path.join(temp, 'service-map.json'), '{');
      expect(() => loader.loadServiceMap()).toThrow('解析失败');
      fs.writeFileSync(path.join(temp, 'device-operation-evidence.json'), '{');
      expect(() => loader.loadOperationEvidence()).toThrow('解析失败');
      fs.writeFileSync(path.join(temp, 'scenario_bad.json'), '{');
      expect(() => loader.scanScenarios()).toThrow('scenario_bad.json');
      fs.writeFileSync(path.join(temp, 'scenario_bad.json'), JSON.stringify({ id: 'same' }));
      fs.writeFileSync(path.join(temp, 'scenario_duplicate.json'), JSON.stringify({ id: 'same' }));
      expect(() => loader.scanScenarios()).toThrow('重复场景ID');
    } finally { fs.rmSync(temp, { recursive: true, force: true }); }
  });
  test('source catalog generates new courses deterministically and check detects stale metadata', () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'lv-config-sync-'));
    try {
      fs.mkdirSync(path.join(temp, 'scripts'), { recursive: true });
      fs.mkdirSync(path.join(temp, 'sim-core'), { recursive: true });
      fs.cpSync(SOURCE, path.join(temp, 'sim-core/config-data'), { recursive: true });
      fs.copyFileSync(path.join(ROOT, 'scripts/sync-config.mjs'), path.join(temp, 'scripts/sync-config.mjs'));
      fs.copyFileSync(path.join(ROOT, 'scripts/diagnostic-public-families.json'), path.join(temp, 'scripts/diagnostic-public-families.json'));
      fs.copyFileSync(path.join(ROOT, 'sim-core/package.json'), path.join(temp, 'sim-core/package.json'));
      const source = path.join(temp, 'sim-core/config-data');
      const extra = read('scenario_S1_T1_to_T2.json'); extra.id = 'S6_CONFIGURATION_ONLY';
      fs.writeFileSync(path.join(source, 'scenario_S6_added.json'), JSON.stringify(extra));
      const catalogPath = path.join(source, 'manifest.json');
      const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
      catalog.contents.push({ file: 'scenario_S6_added.json', type: 'scenario' });
      fs.writeFileSync(catalogPath, JSON.stringify(catalog));
      const script = path.join(temp, 'scripts/sync-config.mjs');
      execFileSync(process.execPath, [script]);
      const target = path.join(temp, 'frontend/public/data/manifest.json');
      const first = fs.readFileSync(target, 'utf8');
      expect(JSON.parse(first).scenarios.some((entry: { id: string }) => entry.id === extra.id)).toBe(true);
      execFileSync(process.execPath, [script]);
      expect(fs.readFileSync(target, 'utf8')).toBe(first);
      expect(spawnSync(process.execPath, [script, '--check']).status).toBe(0);
      const manifest = JSON.parse(first); manifest.scenarios[0].name = 'stale-title';
      fs.writeFileSync(target, JSON.stringify(manifest));
      expect(spawnSync(process.execPath, [script, '--check']).status).toBe(1);
    } finally { fs.rmSync(temp, { recursive: true, force: true }); }
  });
});
