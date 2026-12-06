import * as fs from 'fs';
import * as path from 'path';
import { sha256, profilesForScenario, fivePreventionForScenario } from '../config/ConfigProvider';
import { validateConfigBundle } from '../config/validate';
import { validateLoadCatalog } from '../config/loadCatalog';
import { loadFrontendPure } from './helpers/loadFrontendPure';
const core = { sha256, profilesForScenario, fivePreventionForScenario, validateConfigBundle, validateLoadCatalog };
const files = ['topology.v2.json','rules.v2.json','device-profiles.json','service-map.json','device-operation-evidence.json','loads.v3.json','redundancy_map.json','load_shedding_profiles.json','scenario_S1_T1_to_T2.json'];
function fixture() {
  const contents = new Map(files.map(file => [file, fs.readFileSync(path.resolve(__dirname, '../../config-data', file), 'utf8')]));
  const topology = JSON.parse(contents.get('topology.v2.json')!), scenario = JSON.parse(contents.get('scenario_S1_T1_to_T2.json')!);
  const manifest: any = { kernelVersion: '1', configVersion: topology.version, files: files.map(file => ({ file, sha256: sha256(contents.get(file)!).slice(0,12) })),
    scenarios: [{ id: scenario.id, aliases: [], file: 'scenario_S1_T1_to_T2.json', name: scenario.name, description: 'review scenario', source: 'teaching', version: scenario.version,
      objectiveCount: scenario.objectives.length, difficulty: 1, modeOptions: { demo: true, practice: true, exam: true } }] };
  const fetch = jest.fn(async (url: string) => { const file = url.replace('/data/', ''), raw = file === 'manifest.json' ? JSON.stringify(manifest) : contents.get(file);
    return { ok: raw !== undefined, status: raw === undefined ? 404 : 200, json: async () => JSON.parse(raw!), text: async () => raw! }; });
  const { BrowserConfigProvider } = loadFrontendPure('bridge/configProvider.ts', { 'lv-switchgear-sim-core': core });
  return { contents, manifest, fetch, BrowserConfigProvider, id: scenario.id };
}
const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; });
test('review: verified configuration loads from current source bytes, including 12/64-character digests', async () => {
  const f = fixture(); f.manifest.files[0].sha256 = sha256(f.contents.get(f.manifest.files[0].file)!);
  global.fetch = f.fetch as any;
  const provider = await f.BrowserConfigProvider.create();
  expect((await provider.preloadScenario(f.id)).scenario.id).toBe(f.id);
  expect(provider.loadCatalog).not.toBeNull();
});
test('review: stale but valid shared JSON is rejected by package digest', async () => {
  const f = fixture(); f.contents.set('topology.v2.json', f.contents.get('topology.v2.json')! + '\n'); global.fetch = f.fetch as any;
  await expect(f.BrowserConfigProvider.create()).rejects.toThrow(/摘要不匹配.*topology/);
});
test('review: loads must be declared by the manifest rather than loaded from leftover public files', async () => {
  const f = fixture(); f.manifest.files = f.manifest.files.filter((entry: any) => entry.file !== 'loads.v3.json'); global.fetch = f.fetch as any;
  await expect(f.BrowserConfigProvider.create()).rejects.toThrow(/缺少配置 loads/);
});
test('review: a failed scenario refresh preserves the previously verified cached bundle', async () => {
  const f = fixture(); global.fetch = f.fetch as any; const provider = await f.BrowserConfigProvider.create();
  const before = await provider.preloadScenario(f.id);
  f.contents.set('scenario_S1_T1_to_T2.json', '{}');
  await expect(provider.preloadScenario(f.id)).rejects.toThrow(/摘要不匹配/);
  expect(provider.loadBundle(f.id)).toEqual(before);
});
test('review: scenario version metadata must agree even when payload digest was updated', async () => {
  const f = fixture(), raw = JSON.parse(f.contents.get('scenario_S1_T1_to_T2.json')!); raw.version = 'other-version';
  const updated = JSON.stringify(raw); f.contents.set('scenario_S1_T1_to_T2.json', updated);
  f.manifest.files.find((entry: any) => entry.file === 'scenario_S1_T1_to_T2.json').sha256 = sha256(updated).slice(0,12);
  global.fetch = f.fetch as any; const provider = await f.BrowserConfigProvider.create();
  await expect(provider.preloadScenario(f.id)).rejects.toThrow(/version.*目录/);
});
