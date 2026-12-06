import { serviceMapForDiagnosticScenario } from './virtualServiceOverrides';
import {requireTeachingMeasurements,requireCaseMaterials} from './ConfigProvider';
import type {TeachingMeasurementConfig} from '../types/TeachingMeasurements';
import type {CaseMaterials} from '../types/DiagnosticCases';
/**
 * Configuration Loader Module
 * Loads and parses all JSON configuration files
 */

import * as fs from 'fs';
import * as path from 'path';
import {
  TopologyConfig,
  RulesConfig,
  LoadsConfig,
  RedundancyConfig,
  LoadSheddingConfig,
  Scenario,
  DeviceProfilesConfig,
  FivePreventionConfig
} from '../types';
import { profilesForScenario, fivePreventionForScenario, diagnosticsForScenario } from './ConfigProvider';
import type { DiagnosticConfig, ConfigBundle } from './ConfigProvider';
import { validateLoadCatalog } from './loadCatalog';
import { validateDeviceProfiles, findUncoveredDevices, validateConfigBundle } from './validate';

export interface ScenarioInfo {
  id: string;
  filename: string;
  name?: string;
}

export class ConfigLoader {
  private basePath: string;
  private scenarioCache: Map<string, Scenario> = new Map();
  private scenarioCatalog: ScenarioInfo[] = [];
  private scenarioIndex: Map<string, string> = new Map(); // id -> filename

  constructor(basePath: string = './config-data') {
    this.basePath = basePath;
  }

  private loadJson<T>(filename: string): T {
    const filePath = path.join(this.basePath, filename);
    const content = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(content) as T;
  }

  loadTopology(): TopologyConfig {
    return this.loadJson<TopologyConfig>('topology.v2.json');
  }

  loadRules(): RulesConfig {
    return this.loadJson<RulesConfig>('rules.v2.json');
  }

  loadLoads(): LoadsConfig {
    return this.loadJson<LoadsConfig>('loads.v3.json');
  }

  loadRedundancy(): RedundancyConfig {
    return this.loadJson<RedundancyConfig>('redundancy_map.json');
  }

  loadSheddingProfiles(): LoadSheddingConfig {
    return this.loadJson<LoadSheddingConfig>('load_shedding_profiles.json');
  }

  /**
   * 加载设备行为配置（I1-03/I1-04）。
   * 文件缺失返回 null（旧配置兼容路径）；文件存在则先校验，
   * 坏配置抛出可定位错误（fail-fast），不允许静默当作虚拟设备继续运行。
   */
  /** 加载支路物业服务映射（I5-03）；缺失返回 null（服务展示降级为基本带电） */
  loadServiceMap(): any | null {
    try {
      const serviceMap = this.loadJson<unknown>('service-map.json');
      const problems = validateConfigBundle({ topology: this.loadTopology(), serviceMap });
      if (problems.length) throw new Error(problems.join('; '));
      return serviceMap;
    } catch (err: any) {
      if (err?.code === 'ENOENT') return null;
      throw new Error(`service-map.json 解析失败: ${err.message}`);
    }
  }

  loadDeviceProfiles(topology?: TopologyConfig): DeviceProfilesConfig | null {
    let config: DeviceProfilesConfig;
    try {
      config = this.loadJson<DeviceProfilesConfig>('device-profiles.json');
    } catch (err: any) {
      if (err?.code === 'ENOENT') return null;
      throw new Error(`device-profiles.json 解析失败: ${err.message}`);
    }

    const evidence = this.loadOperationEvidence();
    const problems = validateDeviceProfiles(config, { operationEvidence: evidence ?? undefined });
    if (!evidence && Array.isArray(config?.behaviors) && config.behaviors.some(b => b.visual?.operationEvidenceId)) problems.push('visual.operationEvidenceId: 缺少 device-operation-evidence.json 资料索引');
    if (problems.length > 0) {
      throw new Error(`device-profiles.json 配置无效:\n  - ${problems.join('\n  - ')}`);
    }
    if (topology) {
      const uncovered = findUncoveredDevices(topology, config);
      if (uncovered.length > 0) {
        throw new Error(`device-profiles.json 未覆盖以下设备（既无实例也无 legacy 映射）: ${uncovered.join(', ')}`);
      }
    }
    return config;
  }

  /** Optional index is absent only on the explicit legacy path; a damaged file rejects. */
  loadOperationEvidence(): unknown | null {
    try { return this.loadJson<unknown>('device-operation-evidence.json'); }
    catch (error: unknown) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return null;
      throw new Error(`device-operation-evidence.json 解析失败: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  loadFivePrevention(): FivePreventionConfig | null {
    let raw: FivePreventionConfig;
    try { raw = this.loadJson<FivePreventionConfig>('five-prevention.json'); }
    catch (error: any) {
      if (error?.code === 'ENOENT') return null;
      throw new Error(`five-prevention.json 解析失败: ${error.message}`);
    }
    const errors = validateConfigBundle({ topology: this.loadTopology(), fivePrevention: raw, operationEvidence: this.loadOperationEvidence() ?? undefined });
    if (errors.length) throw new Error(`five-prevention.json 配置无效: ${errors.join('; ')}`);
    return raw;
  }

  loadTeachingMeasurements(): TeachingMeasurementConfig {return this.loadJson('teaching-measurements.json');}
  loadCaseMaterials(id:string): CaseMaterials {if(!/^(?:CA0[1-4]|DX09|DX13)$/.test(id))throw new Error('未知案例材料ID');return this.loadJson(`case_${id}_materials.json`);}
  loadDiagnostics(): DiagnosticConfig {
    return { catalog: this.loadJson('diagnostic-catalog.json'), evidence: this.loadJson('diagnostic-evidence.json'), measurement: this.loadJson('measurement-points.json') };
  }

  loadBundle(scenarioId: string): ConfigBundle {
    const topology = this.loadTopology(), scenario = this.loadScenario(scenarioId);
    const fivePrevention = fivePreventionForScenario(scenario, this.loadFivePrevention());
    const bundle: ConfigBundle = { topology, rules: this.loadRules(), scenario,
      ...(scenario.teachingMeasurements?.enabled ? {teachingMeasurements:requireTeachingMeasurements(scenario,this.loadTeachingMeasurements())} : {}),
      ...(scenario.diagnosticCase ? {caseMaterials:requireCaseMaterials(scenario,this.loadCaseMaterials(scenario.diagnosticCase.materialsId))} : {}),
      deviceProfiles: profilesForScenario(scenario,this.loadDeviceProfiles(topology) ?? undefined), serviceMap: serviceMapForDiagnosticScenario(scenario,this.loadServiceMap() ?? undefined,topology),
      ...(fivePrevention ? { fivePrevention } : {}),
      ...(scenario.diagnostics?.enabled === true ? { diagnostics: diagnosticsForScenario(scenario, this.loadDiagnostics()) } : {}) };
    const errors = validateConfigBundle({ ...bundle, scenarios: [scenario], operationEvidence: this.loadOperationEvidence() ?? undefined });
    if (errors.length) throw new Error(`配置装配无效: ${errors.join('; ')}`);
    return bundle;
  }

  validateAssembly(scenarios: Scenario[] = []): void {
    const topology = this.loadTopology();
    const evidence = this.loadOperationEvidence();
    const resourcePaths = new Set<string>();
    if (evidence && typeof evidence === 'object' && 'documents' in evidence && Array.isArray(evidence.documents)) {
      const projectRoot = path.resolve(this.basePath, '../..');
      for (const document of evidence.documents) if (document && typeof document.path === 'string' && fs.existsSync(path.resolve(projectRoot, document.path))) resourcePaths.add(document.path);
    }
    const problems = validateConfigBundle({ topology, rules: this.loadRules(), deviceProfiles: this.loadDeviceProfiles(topology), scenarios:scenarios.filter(s=>!s.diagnosticCase&&!s.teachingMeasurements?.enabled),
      serviceMap: this.loadServiceMap(), fivePrevention: this.loadFivePrevention(), operationEvidence: evidence ?? undefined, resourcePaths,
      ...(scenarios.some(scenario => scenario.diagnostics?.enabled === true) ? { diagnostics: this.loadDiagnostics() } : {}) });
    for(const scenario of scenarios.filter(s=>s.diagnosticCase||s.teachingMeasurements?.enabled)) problems.push(...validateConfigBundle({topology,rules:this.loadRules(),deviceProfiles:this.loadDeviceProfiles(topology),scenarios:[scenario],serviceMap:this.loadServiceMap(),fivePrevention:this.loadFivePrevention(),operationEvidence:evidence??undefined,resourcePaths,
      ...(scenario.diagnosticCase?{caseMaterials:this.loadCaseMaterials(scenario.diagnosticCase.materialsId)}:{}),...(scenario.teachingMeasurements?.enabled?{teachingMeasurements:this.loadTeachingMeasurements()}:{}),...(scenario.diagnostics?.enabled?{diagnostics:this.loadDiagnostics()}:{} )}));
    const loadFiles = ['loads.v3.json','redundancy_map.json','load_shedding_profiles.json'];
    const present = loadFiles.filter(file => fs.existsSync(path.join(this.basePath, file)));
    if (present.length && present.length !== loadFiles.length) problems.push('loadCatalog: 负荷/备用/减载目录必须一起装配');
    else if (present.length) problems.push(...validateLoadCatalog({ loads: this.loadLoads(), redundancy: this.loadRedundancy(), shedding: this.loadSheddingProfiles() }, topology, this.loadServiceMap() ?? undefined));
    if (problems.length) throw new Error(`配置装配无效:\n  - ${problems.join('\n  - ')}`);
  }

  /**
   * Scan the config directory for scenario files
   * Scenario files must match pattern: scenario_*.json
   */
  scanScenarios(): ScenarioInfo[] {
    const scenarios: ScenarioInfo[] = [];
    const index = new Map<string, string>();
    // Missing or damaged source packages are errors, not an empty successful catalog.
    for (const filename of fs.readdirSync(this.basePath).filter(f => /^scenario_.+\.json$/.test(f)).sort()) {
      let scenario: Scenario;
      try { scenario = this.loadJson<Scenario>(filename); }
      catch (error: unknown) { throw new Error(`${filename} 解析失败: ${error instanceof Error ? error.message : String(error)}`); }
      if (!scenario || typeof scenario.id !== 'string' || !scenario.id.trim()) throw new Error(`${filename}.id: 缺少场景ID`);
      if (index.has(scenario.id)) throw new Error(`${filename}.id: 重复场景ID ${scenario.id}（${index.get(scenario.id)}）`);
      index.set(scenario.id, filename);
      const aliases = 'aliases' in scenario ? scenario.aliases : [];
      if (!Array.isArray(aliases)) throw new Error(`${filename}.aliases: 必须是数组`);
      for (const alias of aliases) {
        if (typeof alias !== 'string' || !alias.trim() || index.has(alias)) throw new Error(`${filename}.aliases: 重复或非法别名 ${alias}`);
        index.set(alias, filename);
      }
      scenarios.push({ id: scenario.id, filename, name: scenario.name });
    }
    this.scenarioIndex = index;
    this.scenarioCatalog = scenarios;
    return scenarios;
  }

  /**
   * Load a scenario by ID
   * Will scan for scenarios if not already indexed
   */
  loadScenario(scenarioId: string): Scenario {
    // Check cache first
    if (this.scenarioCache.has(scenarioId)) {
      return this.scenarioCache.get(scenarioId)!;
    }

    // Check index
    let filename = this.scenarioIndex.get(scenarioId);

    // If not indexed, scan for scenarios
    if (!filename) {
      this.scanScenarios();
      filename = this.scenarioIndex.get(scenarioId);
    }

    if (!filename) {
      throw new Error(`Unknown scenario ID: ${scenarioId}`);
    }

    const scenario = this.loadJson<Scenario>(filename);
    this.validateAssembly([scenario]);
    this.scenarioCache.set(scenarioId, scenario);
    return scenario;
  }

  /**
   * Load all available scenarios
   * Dynamically scans the config directory
   */
  loadAllScenarios(): Scenario[] {
    const scenarioInfos = this.scanScenarios();
    const scenarios: Scenario[] = [];

    for (const info of scenarioInfos) scenarios.push(this.loadScenario(info.id));

    return scenarios;
  }

  /**
   * Get list of available scenario IDs
   */
  getAvailableScenarioIds(): string[] {
    if (this.scenarioIndex.size === 0) {
      this.scanScenarios();
    }
    return this.scenarioCatalog.map(scenario => scenario.id);
  }

  /**
   * Clear scenario cache
   */
  clearCache(): void {
    this.scenarioCache.clear();
    this.scenarioIndex.clear();
    this.scenarioCatalog = [];
  }
}

export default ConfigLoader;
