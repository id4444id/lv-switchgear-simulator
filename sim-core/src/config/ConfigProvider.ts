import { serviceMapForDiagnosticScenario } from './virtualServiceOverrides';
export { serviceMapForDiagnosticScenario } from './virtualServiceOverrides';
import { virtualDiagnosticOverrideError } from './virtualDiagnosticProfileOverrides';
import type { TeachingMeasurementConfig } from '../types/TeachingMeasurements';
import type { CaseMaterials } from '../types/DiagnosticCases';
/** 配置运行时边界：不依赖文件、网络或 UI，可供浏览器和 Node 共用。 */
import type { TopologyConfig, RulesConfig, Scenario, DeviceProfilesConfig, FivePreventionConfig } from '../types';
import type { DiagnosticConfig } from './diagnosticValidation';
export type { DiagnosticConfig, DiagnosticCatalogConfig, DiagnosticEvidenceConfig, MeasurementPointsConfig } from './diagnosticValidation';
import type { ServiceMapConfig } from '../engine/ServiceEngine';

export interface ConfigBundle {
  teachingMeasurements?: TeachingMeasurementConfig;
  caseMaterials?: CaseMaterials;
  diagnostics?: DiagnosticConfig;
  topology: TopologyConfig;
  rules: RulesConfig;
  scenario: Scenario;
  deviceProfiles?: DeviceProfilesConfig;
  serviceMap?: ServiceMapConfig;
  fivePrevention?: FivePreventionConfig;
}
export interface ConfigProvider { loadBundle(scenarioId: string): ConfigBundle }
/** 结构兼容既有 Node ConfigLoader；本模块不导入其实现或 fs。 */
export interface LegacyConfigSource {
  loadTopology(): TopologyConfig;
  loadRules(): RulesConfig;
  loadScenario(scenarioId: string): Scenario;
  loadDeviceProfiles?(topology?: TopologyConfig): DeviceProfilesConfig | null;
  loadServiceMap?(): ServiceMapConfig | null;
  loadFivePrevention?(): FivePreventionConfig | null;
  loadTeachingMeasurements?(): TeachingMeasurementConfig;
  loadCaseMaterials?(id:string): CaseMaterials;
  loadDiagnostics?(): DiagnosticConfig | null;
}
export function adaptConfigProvider(source: ConfigProvider | LegacyConfigSource): ConfigProvider {
  if ('loadBundle' in source) return source;
  return { loadBundle(scenarioId) {
    const topology = source.loadTopology();
    const scenario = source.loadScenario(scenarioId);
    const fivePrevention = fivePreventionForScenario(scenario, source.loadFivePrevention?.());
    return { topology, rules: source.loadRules(), scenario,
      ...(scenario.teachingMeasurements?.enabled ? {teachingMeasurements:requireTeachingMeasurements(scenario,source.loadTeachingMeasurements?.())} : {}),
      ...(scenario.diagnosticCase ? {caseMaterials:requireCaseMaterials(scenario,source.loadCaseMaterials?.(scenario.diagnosticCase.materialsId))} : {}),
      ...(fivePrevention ? { fivePrevention } : {}),
      ...(scenario.diagnostics?.enabled === true ? { diagnostics: diagnosticsForScenario(scenario, source.loadDiagnostics?.()) } : {}),
      deviceProfiles: profilesForScenario(scenario,source.loadDeviceProfiles?.(topology) ?? undefined),
      serviceMap: serviceMapForDiagnosticScenario(scenario,source.loadServiceMap?.() ?? undefined,topology) };
  } };
}
/** Disabled legacy courses retain their original bundle/digest; enabled courses require the definition. */
export function fivePreventionForScenario(scenario: Scenario, config?: FivePreventionConfig | null): FivePreventionConfig | undefined {
  if (scenario.fivePrevention?.enabled !== true) return undefined;
  if (!config) throw new Error(`scenario[${scenario.id}].fivePrevention: 明确启用却缺少five-prevention.json`);
  return config;
}
export function diagnosticsForScenario(scenario: Scenario, config?: DiagnosticConfig | null): DiagnosticConfig | undefined {
  if (scenario.diagnostics?.enabled !== true) return undefined;
  if (!config) throw new Error(`scenario[${scenario.id}].diagnostics: 明确启用却缺少诊断配置`);
  return config;
}
export function bundleProvider(bundle: ConfigBundle): ConfigProvider {
  return { loadBundle(id) { if (id !== bundle.scenario.id) throw new Error(`缺少场景配置: ${id}`); return structuredClone(bundle); } };
}

/** 规范键序保证内容相同、JSON 对象键顺序不同仍得到相同摘要。 */
export function canonicalJson(value: unknown): string {
  const normalize = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(normalize);
    if (item && typeof item === 'object') return Object.fromEntries(Object.entries(item).filter(([, v]) => v !== undefined).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, child]) => [key, normalize(child)]));
    return item;
  };
  return JSON.stringify(normalize(value));
}

/** 同步 SHA-256；使用标准 32 位整数运算和 UTF-8，浏览器不需要 Node crypto。 */
export function sha256(text: string): string {
  const input = new TextEncoder().encode(text);
  const length = Math.ceil((input.length + 9) / 64) * 64;
  const data = new Uint8Array(length); data.set(input); data[input.length] = 0x80;
  const view = new DataView(data.buffer);
  const bits = input.length * 8;
  view.setUint32(length - 8, Math.floor(bits / 0x100000000)); view.setUint32(length - 4, bits >>> 0);
  const constants = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
  const hash = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  const rotate = (v: number, n: number) => (v >>> n) | (v << (32 - n));
  const words = new Int32Array(64);
  for (let offset = 0; offset < length; offset += 64) {
    for (let i = 0; i < 16; i++) words[i] = view.getInt32(offset + i * 4);
    for (let i = 16; i < 64; i++) {
      const x = words[i - 15], y = words[i - 2];
      words[i] = (words[i - 16] + (rotate(x, 7) ^ rotate(x, 18) ^ (x >>> 3)) + words[i - 7] + (rotate(y, 17) ^ rotate(y, 19) ^ (y >>> 10))) | 0;
    }
    let [a,b,c,d,e,f,g,h] = hash;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) + ((e & f) ^ (~e & g)) + constants[i] + words[i]) | 0;
      const t2 = ((rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h=g; g=f; f=e; e=(d+t1)|0; d=c; c=b; b=a; a=(t1+t2)|0;
    }
    [a,b,c,d,e,f,g,h].forEach((v, i) => { hash[i] = (hash[i] + v) | 0; });
  }
  return hash.map(value => (value >>> 0).toString(16).padStart(8, '0')).join('');
}
export function configDigest(bundle: ConfigBundle): string { return sha256(canonicalJson(bundle)); }

/** Explicit virtual teaching capabilities apply to a cloned per-course bundle, never the shared asset catalog. */
export function profilesForScenario(scenario: Scenario, profiles?: DeviceProfilesConfig): DeviceProfilesConfig | undefined {
  const overrides=scenario.diagnostics?.virtualDeviceOverrides;
  if(overrides===undefined) return profiles;
  if(!Array.isArray(overrides))throw new Error('虚拟附件覆盖必须为数组');
  if(!overrides.length) return profiles;
  if(scenario.diagnostics?.enabled!==true || scenario.diagnostics.virtualTeaching!==true || !profiles || !Array.isArray(overrides)) throw new Error('诊断附件覆盖仅允许明确虚拟教学场景');
  const result=structuredClone(profiles),seen=new Set<string>();
  for(const override of overrides) {
    if(virtualDiagnosticOverrideError(override) || seen.has(override.deviceId)) throw new Error('虚拟附件覆盖设备/附件/能力参数无效或重复');
    seen.add(override.deviceId);
    const instance=result.instances.find(i=>i.id===override.deviceId),profile=result.behaviors.find(p=>p.id===instance?.profileId);
    if(!instance || !profile?.teaching) throw new Error('真实或未知设备不允许虚拟附件覆盖');
    const attachments=new Map([...profile.attachments,...(instance.overrides?.attachments??[])].map(item=>[item.id,item]));
    for(const attachment of override.attachments)attachments.set(attachment.id,structuredClone(attachment));
    instance.overrides={...instance.overrides,attachments:[...attachments.values()],
      ...(override.capabilities?{capabilities:{...instance.overrides?.capabilities,...override.capabilities}}:{}),
      ...(override.parameters?{parameters:{...instance.overrides?.parameters,...override.parameters}}:{})};
  }
  return result;
}

export function requireTeachingMeasurements(scenario:Scenario,config?:TeachingMeasurementConfig): TeachingMeasurementConfig {
 if(!config || !config.scenes?.some(scene=>scene.sceneId===scenario.id)) throw new Error('teachingMeasurements: 缺少对应课程模型');return config;
}
export function requireCaseMaterials(scenario:Scenario,materials?:CaseMaterials): CaseMaterials {
 if(!materials || materials.id!==scenario.diagnosticCase?.materialsId) throw new Error('caseMaterials: 材料缺失或ID不匹配');return materials;
}
