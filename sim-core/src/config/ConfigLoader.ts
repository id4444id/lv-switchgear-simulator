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
  DeviceProfilesConfig
} from '../types';
import { validateDeviceProfiles, findUncoveredDevices } from './validate';

export interface ScenarioInfo {
  id: string;
  filename: string;
  name?: string;
}

export class ConfigLoader {
  private basePath: string;
  private scenarioCache: Map<string, Scenario> = new Map();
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
      return this.loadJson<any>('service-map.json');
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

    const problems = validateDeviceProfiles(config);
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

  /**
   * Scan the config directory for scenario files
   * Scenario files must match pattern: scenario_*.json
   */
  scanScenarios(): ScenarioInfo[] {
    const scenarios: ScenarioInfo[] = [];

    try {
      const files = fs.readdirSync(this.basePath);
      const scenarioFiles = files.filter(f => f.startsWith('scenario_') && f.endsWith('.json'));

      for (const filename of scenarioFiles) {
        try {
          const scenario = this.loadJson<Scenario>(filename);
          scenarios.push({
            id: scenario.id,
            filename,
            name: scenario.name
          });
          // Build index
          this.scenarioIndex.set(scenario.id, filename);
        } catch (e) {
          console.warn(`[ConfigLoader] Failed to parse scenario file ${filename}:`, e);
        }
      }
    } catch (e) {
      console.warn(`[ConfigLoader] Failed to scan scenarios directory:`, e);
    }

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

    // Still not found? Try legacy mapping as fallback
    if (!filename) {
      const legacyMapping: Record<string, string> = {
        'S1_T1_MAINT_TO_T2': 'scenario_S1_T1_to_T2.json',
        'S2_T4_MAINT_TO_T3': 'scenario_S2_T4_to_T3.json',
        'S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3': 'scenario_S3_ATS_backfeed_BUS3.json',
        'S3_ATS_BACKFEED_BUS3': 'scenario_S3_ATS_backfeed_BUS3.json'
      };
      filename = legacyMapping[scenarioId];
    }

    if (!filename) {
      throw new Error(`Unknown scenario ID: ${scenarioId}`);
    }

    const scenario = this.loadJson<Scenario>(filename);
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

    for (const info of scenarioInfos) {
      try {
        const scenario = this.loadScenario(info.id);
        scenarios.push(scenario);
      } catch (e) {
        console.warn(`[ConfigLoader] Failed to load scenario ${info.id}:`, e);
      }
    }

    return scenarios;
  }

  /**
   * Get list of available scenario IDs
   */
  getAvailableScenarioIds(): string[] {
    if (this.scenarioIndex.size === 0) {
      this.scanScenarios();
    }
    return Array.from(this.scenarioIndex.keys());
  }

  /**
   * Clear scenario cache
   */
  clearCache(): void {
    this.scenarioCache.clear();
  }
}

export default ConfigLoader;
