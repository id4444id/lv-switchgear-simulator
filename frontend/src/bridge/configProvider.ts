import {requireTeachingMeasurements,requireCaseMaterials} from 'lv-switchgear-sim-core';
import { profilesForScenario } from 'lv-switchgear-sim-core';
import { validateConfigBundle, validateLoadCatalog, sha256, fivePreventionForScenario, diagnosticsForScenario } from 'lv-switchgear-sim-core';
import type { LoadCatalog, ConfigBundle, ConfigProvider, TopologyConfig, RulesConfig, DeviceProfilesConfig, Scenario } from 'lv-switchgear-sim-core';

import { loadScenarioCatalog } from './scenarioCatalog';
import type { ScenarioCatalog } from './scenarioCatalog';
export { loadScenarioCatalog } from './scenarioCatalog';
export type { ScenarioCatalogEntry, ScenarioCatalog, TrainingMode } from './scenarioCatalog';
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** A valid JSON shape is insufficient if it belongs to another/stale configuration package. */
async function fetchVerifiedJson(catalog: ScenarioCatalog, file: string): Promise<unknown> {
    const expected = catalog.files.find(entry => entry.file === file)?.sha256;
    if (!expected) throw new Error(`manifest.json.files 缺少配置 ${file}`);
    const response = await fetch(`/data/${file}`);
    if (!response.ok) throw new Error(`配置加载失败 ${file}（HTTP ${response.status}）`);
    const source = await response.text();
    if (!sha256(source).startsWith(expected.toLowerCase())) throw new Error(`配置摘要不匹配 ${file}，请重新同步配置包`);
    try { return JSON.parse(source); } catch { throw new Error(`配置JSON损坏 ${file}`); }
}

/** Preload HTTP resources once, then expose the same synchronous bundle interface as Node. */
export class BrowserConfigProvider implements ConfigProvider {
    private readonly loaded = new Map<string, ConfigBundle>();
    readonly catalog: ScenarioCatalog;
    readonly shared: Omit<ConfigBundle, 'scenario'>;
    private readonly operationEvidence: unknown;
    loadCatalog: LoadCatalog | null = null;
    private constructor(catalog: ScenarioCatalog, shared: Omit<ConfigBundle, 'scenario'>, operationEvidence: unknown) {
        this.catalog = catalog; this.shared = shared; this.operationEvidence = operationEvidence;
    }

    static async create(): Promise<BrowserConfigProvider> {
        const catalog = await loadScenarioCatalog();
        for (const name of ['topology.v2.json','rules.v2.json','device-profiles.json','service-map.json','device-operation-evidence.json','loads.v3.json','redundancy_map.json','load_shedding_profiles.json']) if (!catalog.files.some(file => file.file === name)) throw new Error(`manifest.json.files 缺少配置 ${name}`);
        const [topology, rules, profiles, services, evidence, safety] = await Promise.all([
            fetchVerifiedJson(catalog, 'topology.v2.json'), fetchVerifiedJson(catalog, 'rules.v2.json'), fetchVerifiedJson(catalog, 'device-profiles.json'),
            fetchVerifiedJson(catalog, 'service-map.json'), fetchVerifiedJson(catalog, 'device-operation-evidence.json'),
            catalog.files.some(file => file.file === 'five-prevention.json') ? fetchVerifiedJson(catalog, 'five-prevention.json') : undefined,
        ]);
        const typedRules = rules as RulesConfig;
        const typedTopology = topology as TopologyConfig;
        const typedProfiles = profiles as DeviceProfilesConfig;
        const typedServices = services as ConfigBundle['serviceMap'];
        if (!object(topology) || !object(profiles) || !object(services) || !object(evidence)) throw new Error('配置装配缺少必需对象');
        if (!object(rules) || !Array.isArray(rules.rules)) throw new Error('rules.v2.json.rules 必须是数组');
        // The pure validator verifies all domain references before these casts cross the boundary.
        const problems = validateConfigBundle({ topology: typedTopology, deviceProfiles: typedProfiles,
            serviceMap: services, fivePrevention: safety, operationEvidence: evidence });
        if (problems.length) throw new Error(`配置装配无效：${problems.join('; ')}`);
        if (typedTopology.version !== catalog.configVersion) throw new Error('manifest.json.configVersion 与拓扑不兼容');
        const provider = new BrowserConfigProvider(catalog, { topology: typedTopology, rules: typedRules,
            deviceProfiles: typedProfiles, serviceMap: typedServices, ...(safety !== undefined ? { fivePrevention: safety as ConfigBundle['fivePrevention'] } : {}) }, evidence);
        const [loads, redundancy, shedding] = await Promise.all(['loads.v3.json', 'redundancy_map.json', 'load_shedding_profiles.json'].map(file => fetchVerifiedJson(catalog, file)));
        const loadCatalog = { loads, redundancy, shedding } as LoadCatalog;
        const loadErrors = validateLoadCatalog(loadCatalog, typedTopology, typedServices);
        if (loadErrors.length) throw new Error(`负荷目录无效：${loadErrors.join('; ')}`);
        provider.loadCatalog = loadCatalog;
        return provider;
    }
    async preloadScenario(id: string): Promise<ConfigBundle> {
        const entry = this.catalog.scenarios.find(scenario => scenario.id === id || scenario.aliases.includes(id));
        if (!entry) throw new Error(`未知场景: ${id}`);
        const raw = await fetchVerifiedJson(this.catalog, entry.file);
        const scenario = raw as Scenario;
        if (!object(raw) || raw.id !== entry.id || raw.version !== entry.version) throw new Error(`${entry.file}.id/version 与目录不一致`);
        // Only explicitly enabled courses fetch the local engine definitions. Legacy bundles keep their original digest.
        const diagnostics = scenario.diagnostics?.enabled === true ? diagnosticsForScenario(scenario, {
            catalog: await fetchVerifiedJson(this.catalog, 'diagnostic-catalog.json') as NonNullable<ConfigBundle['diagnostics']>['catalog'],
            evidence: await fetchVerifiedJson(this.catalog, 'diagnostic-evidence.json') as NonNullable<ConfigBundle['diagnostics']>['evidence'],
            measurement: await fetchVerifiedJson(this.catalog, 'measurement-points.json') as NonNullable<ConfigBundle['diagnostics']>['measurement'],
        }) : undefined;
        const teachingMeasurements=scenario.teachingMeasurements?.enabled ? requireTeachingMeasurements(scenario,await fetchVerifiedJson(this.catalog,'teaching-measurements.json') as NonNullable<ConfigBundle['teachingMeasurements']>) : undefined;
        const caseMaterials=scenario.diagnosticCase ? requireCaseMaterials(scenario,await fetchVerifiedJson(this.catalog,`case_${scenario.diagnosticCase.materialsId}_materials.json`) as NonNullable<ConfigBundle['caseMaterials']>) : undefined;
        const problems = validateConfigBundle({ ...this.shared, ...(teachingMeasurements ? {teachingMeasurements} : {}), ...(caseMaterials ? {caseMaterials} : {}), ...(diagnostics ? { diagnostics } : {}), scenarios: [scenario], operationEvidence: this.operationEvidence });
        if (problems.length) throw new Error(`课程配置无效：${problems.join('; ')}`);
        const { fivePrevention: definition, ...shared } = this.shared;
        const fivePrevention = fivePreventionForScenario(scenario, definition);
        const bundle: ConfigBundle = { ...shared, ...(teachingMeasurements ? {teachingMeasurements} : {}), ...(caseMaterials ? {caseMaterials} : {}), deviceProfiles:profilesForScenario(scenario,shared.deviceProfiles), scenario, ...(fivePrevention ? { fivePrevention } : {}), ...(diagnostics ? { diagnostics } : {}) };
        this.loaded.set(entry.id, bundle);
        for (const alias of entry.aliases) this.loaded.set(alias, bundle);
        return this.loadBundle(id);
    }
    loadBundle(id: string): ConfigBundle {
        const bundle = this.loaded.get(id);
        if (!bundle) throw new Error(`课程尚未预加载: ${id}`);
        return structuredClone(bundle);
    }
}
export const loadConfigBundle = async (scenarioId: string): Promise<ConfigBundle> =>
    (await BrowserConfigProvider.create()).preloadScenario(scenarioId);
