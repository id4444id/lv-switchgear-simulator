import fs from 'fs';
import path from 'path';
import { ConfigLoader } from '../config/ConfigLoader';
import { configDigest, sha256, profilesForScenario, fivePreventionForScenario, diagnosticsForScenario, adaptConfigProvider } from '../config/ConfigProvider';
import { validateConfigBundle } from '../config/validate';
import { validateDiagnosticConfig } from '../config/diagnosticValidation';
import { validateLoadCatalog } from '../config/loadCatalog';
import { loadFrontendPure } from './helpers/loadFrontendPure';
const dir = path.resolve(__dirname, '../../config-data');
const read = (name: string) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
const loader = new ConfigLoader(dir);
const definitions = () => ({ catalog: read('diagnostic-catalog.json'), evidence: read('diagnostic-evidence.json'), measurement: read('measurement-points.json') });
const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; });
describe('diagnostic assembly boundaries', () => {
  test('legacy bundles omit diagnostics; enabled bundles digest all three definitions', () => {
    const legacy = loader.loadBundle('S1_T1_MAINT_TO_T2');
    expect(legacy).not.toHaveProperty('diagnostics');
    expect(configDigest(legacy)).toBe(configDigest({ ...legacy, diagnostics: undefined }));
    const active = loader.loadBundle('DX03');
    expect(active.diagnostics).toEqual(definitions());
    const changed = structuredClone(active); changed.diagnostics!.measurement.points[0].sourceId = 'different';
    expect(configDigest(changed)).not.toBe(configDigest(active));
    expect(() => diagnosticsForScenario(active.scenario, null)).toThrow(/缺少诊断配置/);
    expect(() => adaptConfigProvider({ loadTopology: () => legacy.topology, loadRules: () => legacy.rules, loadScenario: () => active.scenario }).loadBundle('DX03')).toThrow(/缺少诊断配置/);
  });
  test('references, duplicate ids, unsupported models, dimensions and invalid time fail with paths', () => {
    const config = definitions();
    config.measurement.points[0].targetId = 'missing';
    config.measurement.points[1].id = config.measurement.points[0].id;
    config.measurement.points[2].sourceId = 'missing';
    config.measurement.points[3].validityMs = -1;
    config.measurement.points[4].unit = 'V';
    config.catalog.templates[0].requiredCapabilities = ['full-electromagnetic-network'];
    const errors = validateDiagnosticConfig(config, loader.loadTopology()).join('\n');
    for (const part of ['targetId', '重复ID', 'sourceId', 'validityMs', '.unit', 'requiredCapabilities']) expect(errors).toContain(part);
    const noConfig = validateConfigBundle({topology: loader.loadTopology(), scenarios: [read('scenario_DX03.json')]}).join('\n');
    expect(noConfig).toContain('diagnostics');
  });
  test('browser and Node assemble byte-identical diagnostic definitions and bundle digests', async () => {
    const scenario = read('scenario_DX03.json'), topology = loader.loadTopology();
    const files = ['topology.v2.json','rules.v2.json','device-profiles.json','service-map.json','device-operation-evidence.json','loads.v3.json','redundancy_map.json','load_shedding_profiles.json','five-prevention.json','diagnostic-catalog.json','diagnostic-evidence.json','measurement-points.json','scenario_DX03.json'];
    const contents = new Map(files.map(file => [file, fs.readFileSync(path.join(dir, file), 'utf8')]));
    const manifest = {kernelVersion:'1',configVersion:topology.version,files:files.map(file => ({file,sha256:sha256(contents.get(file)!)})),scenarios:[{id:scenario.id,aliases:[],file:'scenario_DX03.json',name:scenario.name,description:scenario.description,source:scenario.source,version:scenario.version,objectiveCount:scenario.objectives.length,difficulty:scenario.difficulty,modeOptions:scenario.modeOptions}]};
    global.fetch = jest.fn(async (url: string) => {
      const file = url.replace('/data/', ''), raw = file === 'manifest.json' ? JSON.stringify(manifest) : contents.get(file);
      return {ok:raw !== undefined,status:raw === undefined ? 404 : 200,text:async () => raw!,json:async () => JSON.parse(raw!)};
    }) as any;
    const { BrowserConfigProvider } = loadFrontendPure('bridge/configProvider.ts', {'lv-switchgear-sim-core':{sha256,profilesForScenario,fivePreventionForScenario,diagnosticsForScenario,validateConfigBundle,validateLoadCatalog}});
    const browser = await BrowserConfigProvider.create();
    const bundle = await browser.preloadScenario('DX03');
    expect(bundle).toEqual(loader.loadBundle('DX03'));
    expect(configDigest(bundle)).toBe(configDigest(loader.loadBundle('DX03')));
    contents.delete('measurement-points.json');
    await expect(browser.preloadScenario('DX03')).rejects.toThrow(/measurement-points/);
    expect(browser.loadBundle('DX03')).toEqual(bundle);
  });
});

test('诊断规则和维修定义严格验证证据引用、空条件和维修安全边界', () => {
  const config = definitions();
  config.catalog.diagnosisRules[0].alternatives = [[]];
  config.catalog.diagnosisRules[1].alternatives[0][0].value = null;
  config.catalog.diagnosisRules[2].alternatives[0][0].pointId = 'missing';
  config.catalog.maintenanceDefinitions[0].requiredConditions = ['permit'];
  config.catalog.maintenanceDefinitions[1].sourceIds = ['missing'];
  config.catalog.maintenanceDefinitions[2].faultKinds = ['deviceState'];
  const errors = validateDiagnosticConfig(config, loader.loadTopology()).join('\n');
  for (const part of ['alternatives', '.value', '.pointId', '安全条件', '未知来源', '交接不得清除故障']) expect(errors).toContain(part);
});

test('虚拟附件覆盖只作用于新课克隆并纳入摘要，重复装配幂等',()=>{
 const baseline=loader.loadDeviceProfiles(loader.loadTopology())!;
 const copy=structuredClone(baseline), bundle=loader.loadBundle('DX04_AUTHORIZED');
 expect(loader.loadDeviceProfiles(loader.loadTopology())).toEqual(copy);
 expect(bundle.deviceProfiles).not.toEqual(baseline);
 expect(profilesForScenario(bundle.scenario,bundle.deviceProfiles)).toEqual(bundle.deviceProfiles);
 const bad=structuredClone(bundle.scenario);bad.diagnostics!.virtualTeaching=false;
 expect(()=>profilesForScenario(bad,baseline)).toThrow('虚拟教学');
 const real=structuredClone(baseline),instance=real.instances.find(i=>i.id==='1AA0')!;real.behaviors.find(p=>p.id===instance.profileId)!.teaching=false;
 expect(()=>profilesForScenario(bundle.scenario,real)).toThrow('真实');
});
