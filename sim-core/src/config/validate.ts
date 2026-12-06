import type { FivePreventionConfig } from '../types';
import {validateTeachingMeasurementConfig} from './teachingMeasurementValidation';
import {validateCaseMaterials} from './caseValidation';
import { validateDiagnosticConfig } from './diagnosticValidation';
/**
 * Scenario runtime validation (P1-15)
 * 场景在装配期做结构与引用校验：目标类型、设备/节点引用、事件延时参数。
 * 校验失败抛出含场景 id 与字段路径的错误（fail-fast），不允许带病运行。
 */

import { validateFivePreventionConfig } from './fivePreventionValidation';
export { validateFivePreventionConfig } from './fivePreventionValidation';
import { validateEventEnvelope } from '../types/events';
import { validateSourceDefinitions } from './sourceDefinitions';
import { DeviceProfilesConfig, RulesConfig, Scenario, TopologyConfig } from '../types';

const KNOWN_OBJECTIVE_TYPES = ['NODE_ENERGIZED', 'NO_RULE_VIOLATION', 'DEVICE_STATE'];
const KNOWN_EVENT_TYPES = ['SOURCE_CHANGE', 'GEN_READY', 'EXTERNAL_TRIGGER', 'GEN_STOP'];

export function validateScenario(scenario: Scenario, topology: TopologyConfig, rules?: RulesConfig, fivePrevention?: unknown): void {
  const problems: string[] = [];

  const nodeIds = new Set(topology.nodes.map(n => n.id));
  const deviceIds = new Set(topology.devices.map(d => d.id));
  const paramNames = new Set(Object.keys(scenario.parameters ?? {}));

  if (!Array.isArray(scenario.objectives)) {
    problems.push('objectives 必须是数组');
  } else {
    for (const o of scenario.objectives) {
      if (!o.id) { problems.push('objective 缺少 id'); continue; }
      if (!KNOWN_OBJECTIVE_TYPES.includes(o.type)) {
        problems.push(`objectives[${o.id}]: 未知目标类型 "${o.type}"（支持: ${KNOWN_OBJECTIVE_TYPES.join('/')}）`);
        continue;
      }
      for (const id of o.requiresObjectiveIds ?? []) {
        const index = scenario.objectives.findIndex(candidate => candidate.id === id);
        if (index < 0 || index >= scenario.objectives.indexOf(o) || scenario.objectives[index].type === 'NO_RULE_VIOLATION') {
          problems.push(`objectives[${o.id}]: 前置目标 "${id}" 必须是之前定义的状态目标`);
        }
      }
      if (o.type === 'NODE_ENERGIZED') {
        if (!o.nodeId) problems.push(`objectives[${o.id}]: 缺少 nodeId`);
        else if (!nodeIds.has(o.nodeId)) problems.push(`objectives[${o.id}]: 节点 "${o.nodeId}" 不存在于拓扑`);
      }
      if (o.type === 'DEVICE_STATE') {
        if (!o.deviceId) problems.push(`objectives[${o.id}]: 缺少 deviceId`);
        else if (!deviceIds.has(o.deviceId)) problems.push(`objectives[${o.id}]: 设备 "${o.deviceId}" 不存在于拓扑`);
        if (!o.expect || Object.keys(o.expect).length === 0) {
          problems.push(`objectives[${o.id}]: 缺少 expect 字段（历史 state 字段请改名为 expect）`);
        }
      }
      if (o.type === 'NO_RULE_VIOLATION' && (!o.ruleIds || o.ruleIds.length === 0)) {
        problems.push(`objectives[${o.id}]: 缺少 ruleIds`);
      }
      if (o.finalState === true && o.type === 'NO_RULE_VIOLATION') {
        problems.push(`objectives[${o.id}]: NO_RULE_VIOLATION 本身按现态持续评估，无需 finalState`);
      }
    }
  }

  if (!Array.isArray(scenario.events)) {
    problems.push('events 必须是数组');
  } else {
    const triggerNames = new Set(scenario.events.filter(e => e.type === 'EXTERNAL_TRIGGER').map(e => e.triggerName));
    for (const step of scenario.procedure?.steps ?? []) {
      if (step.onAcceptedTrigger && !triggerNames.has(step.onAcceptedTrigger)) problems.push(`procedure.steps[${step.id}]: onAcceptedTrigger "${step.onAcceptedTrigger}" 未定义`);
    }
    for (const e of scenario.events) {
      if (e.startOnTrigger && !triggerNames.has(e.startOnTrigger)) problems.push(`events[${e.id}]: startOnTrigger "${e.startOnTrigger}" 未定义`);
      if (!KNOWN_EVENT_TYPES.includes(e.type)) {
        problems.push(`events[${e.id}]: 未知事件类型 "${e.type}"`);
      }
      if (e.afterParam && !paramNames.has(e.afterParam)) {
        problems.push(`events[${e.id}]: afterParam "${e.afterParam}" 未在 parameters 中定义`);
      }
      if (e.type === 'EXTERNAL_TRIGGER' && !e.triggerName) {
        problems.push(`events[${e.id}]: EXTERNAL_TRIGGER 缺少 triggerName`);
      }
      if (e.startOnTrigger && e.type === 'EXTERNAL_TRIGGER') {
        problems.push(`events[${e.id}]: EXTERNAL_TRIGGER 不支持 startOnTrigger`);
      }
    }
  }

  const switchIds = new Set(topology.devices.filter(d => d.type === 'SWITCH_FIXED_ROTARY').map(d => d.id));
  for (const id of Object.keys(scenario.initState?.breakers ?? {})) {
    if (!deviceIds.has(id)) {
      problems.push(`initState.breakers["${id}"]: 设备不存在于拓扑（旋转开关请放在 initState.switches）`);
    } else if (switchIds.has(id)) {
      problems.push(`initState.breakers["${id}"]: 是旋转开关，请移到 initState.switches`);
    }
  }
  for (const id of Object.keys(scenario.initState?.switches ?? {})) {
    if (!switchIds.has(id)) {
      problems.push(`initState.switches["${id}"]: 不是旋转开关或不存在于拓扑`);
    }
  }
  for (const id of Object.keys(scenario.initState?.ats ?? {})) {
    if (!deviceIds.has(id)) {
      problems.push(`initState.ats["${id}"]: 设备不存在于拓扑`);
    }
  }

  problems.push(...validateCourseAndScoring(scenario, topology, rules, fivePrevention));
  if (problems.length > 0) {
    throw new Error(`场景 ${scenario.id ?? '(无id)'} 配置无效:\n  - ${problems.join('\n  - ')}`);
  }
}

export default validateScenario;

// ============ 设备行为配置校验（I1-03） ============

const KNOWN_KINDS = ['ACB_DRAWOUT', 'SWITCH_FIXED_ROTARY', 'ATS_ASCO_BYPASS'];

/**
 * 校验 device-profiles.json：重复 ID、未知引用、必填缺失、能力矛盾、依据合法性。
 * 返回问题列表（空数组 = 通过）；由 ConfigLoader 汇总为可定位错误抛出。
 */
type JsonObject = Record<string, unknown>;
const isObject = (value: unknown): value is JsonObject => !!value && typeof value === 'object' && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const CAPABILITY_KEYS = ['rackIn', 'rackOut', 'manualCharge', 'electricRecharge', 'closeAtTest', 'loto', 'keyInterlock'] as const;

export interface ProfileValidationContext {
  operationEvidence?: unknown;
  assetIds?: ReadonlySet<string>;
}

export function validateDeviceProfiles(config: DeviceProfilesConfig, context: ProfileValidationContext = {}): string[] {
  const problems: string[] = [];
  if (!isObject(config)) return ['device-profiles.json: 必须是对象'];
  if (!isText(config.version)) problems.push('version: 缺少版本');
  if (!Array.isArray(config.behaviors) || config.behaviors.length === 0) return [...problems, 'behaviors: 至少需要一个行为配置'];
  if (!Array.isArray(config.instances)) return [...problems, 'instances: 必须是数组'];
  const behaviorMap = new Map<string, JsonObject>();
  for (const [index, value] of config.behaviors.entries()) {
    if (!isObject(value)) { problems.push(`behaviors[${index}]: 必须是对象`); continue; }
    const at = `behaviors[${value.id ?? index}]`;
    if (!isText(value.id)) { problems.push(`${at}: 缺少 id`); continue; }
    if (behaviorMap.has(value.id)) { problems.push(`${at}: 重复的行为配置 id`); continue; }
    behaviorMap.set(value.id, value);
    if (!KNOWN_KINDS.includes(String(value.kind))) problems.push(`${at}: 未知设备类型 "${value.kind}"`);
    for (const field of ['version', 'title']) if (!isText(value[field])) problems.push(`${at}: 缺少 ${field}`);
    if (typeof value.teaching !== 'boolean') problems.push(`${at}: 缺少 teaching 标识`);
    validateCapabilities(`${at}.capabilities`, value.capabilities, false, problems);
    validateParameters(`${at}.parameters`, value.parameters, problems);
    validateMechanism(`${at}.mechanism`, value.mechanism, false, problems);
    validateAttachments(`${at}.attachments`, value.attachments, problems, context);
    validateEffectiveCapabilities(at, value.kind, value.capabilities, value.attachments, problems);
    validateVisual(`${at}.visual`, value.visual, value.kind, problems, context);
    collectEvidenceProblems(`${at}.evidence`, value.evidence, problems, context);
  }
  const instanceIds = new Set<string>();
  for (const [index, inst] of config.instances.entries()) {
    if (!isObject(inst)) { problems.push(`instances[${index}]: 必须是对象`); continue; }
    const at = `instances[${inst.id ?? index}]`;
    if (!isText(inst.id)) { problems.push(`${at}: 缺少 id`); continue; }
    if (instanceIds.has(inst.id)) problems.push(`${at}: 重复的设备实例 id`);
    instanceIds.add(inst.id);
    if (!isText(inst.profileId)) { problems.push(`${at}: 缺少 profileId`); continue; }
    const profile = behaviorMap.get(inst.profileId);
    if (!profile) problems.push(`${at}: 引用了不存在的行为配置 "${inst.profileId}"`);
    collectEvidenceProblems(`${at}.evidence`, inst.evidence, problems, context);
    if (inst.overrides !== undefined) {
      if (!isObject(inst.overrides)) { problems.push(`${at}.overrides: 必须是对象`); continue; }
      const override = inst.overrides;
      for (const key of Object.keys(override)) if (!['capabilities','parameters','attachments','visual','mechanism'].includes(key)) problems.push(`${at}.overrides.${key}: 未知覆盖字段`);
      if (override.mechanism !== undefined) validateMechanism(`${at}.overrides.mechanism`, override.mechanism, true, problems);
      if (override.capabilities !== undefined) validateCapabilities(`${at}.overrides.capabilities`, override.capabilities, true, problems);
      if (override.parameters !== undefined) validateParameters(`${at}.overrides.parameters`, override.parameters, problems);
      if (override.attachments !== undefined) validateAttachments(`${at}.overrides.attachments`, override.attachments, problems, context);
      if (override.visual !== undefined) validateVisual(`${at}.overrides.visual`, override.visual, profile?.kind, problems, context);
      const capabilities = { ...(isObject(profile?.capabilities) ? profile.capabilities : {}), ...(isObject(override.capabilities) ? override.capabilities : {}) };
      validateEffectiveCapabilities(`${at}.overrides`, profile?.kind, capabilities, override.attachments ?? profile?.attachments, problems);
    }
  }
  if (!isObject(config.legacyTypeMapping)) problems.push('legacyTypeMapping: 必须是对象');
  else for (const [legacy, target] of Object.entries(config.legacyTypeMapping)) {
    if (!['ACB_DRAWOUT','ACB_DRAWOUT_WITH_LOTO','SWITCH_FIXED_ROTARY','ATS_ASCO_BYPASS'].includes(legacy)) problems.push(`legacyTypeMapping["${legacy}"]: 未知设备类型`);
    if (!isText(target) || !behaviorMap.has(target)) problems.push(`legacyTypeMapping["${legacy}"]: 指向不存在的行为配置 "${target}"`);
  }
  return problems;
}

function validateCapabilities(at: string, value: unknown, partial: boolean, problems: string[]): void {
  if (!isObject(value)) { problems.push(`${at}: 必须是对象`); return; }
  for (const key of CAPABILITY_KEYS) if ((!partial || value[key] !== undefined) && typeof value[key] !== 'boolean') problems.push(`${at}: 缺少或非法 ${key}`);
  for (const key of Object.keys(value)) if (!CAPABILITY_KEYS.includes(key as typeof CAPABILITY_KEYS[number])) problems.push(`${at}.${key}: 未知能力`);
}
function validateParameters(at: string, value: unknown, problems: string[]): void {
  if (!isObject(value)) { problems.push(`${at}: 必须是对象`); return; }
  for (const [key, parameter] of Object.entries(value)) {
    if (!['number','string','boolean'].includes(typeof parameter) || (typeof parameter === 'number' && !Number.isFinite(parameter))) problems.push(`${at}.${key}: 必须是有限数值、字符串或布尔值`);
    if (key === 'electricRechargeMs' && (typeof parameter !== 'number' || !Number.isFinite(parameter) || parameter <= 0)) problems.push(`${at}.${key}: 必须是有限正数`);
  }
}
function validateAttachments(at: string, value: unknown, problems: string[], context: ProfileValidationContext): void {
  if (!Array.isArray(value)) { problems.push(`${at}: 必须是数组`); return; }
  const ids = new Set<string>();
  for (const [index, attachment] of value.entries()) {
    const a = `${at}[${index}]`;
    if (!isObject(attachment)) { problems.push(`${a}: 必须是对象`); continue; }
    if (!isText(attachment.id)) problems.push(`${a}: 缺少 id`);
    else { if (ids.has(attachment.id)) problems.push(`${a}: 重复附件 ${attachment.id}`); ids.add(attachment.id); }
    if (typeof attachment.installed !== 'boolean') problems.push(`${a}: 缺少 installed`);
    if (attachment.parameters !== undefined) validateParameters(`${a}.parameters`, attachment.parameters, problems);
    if (attachment.evidence !== undefined) validateEvidence(`${a}.evidence`, attachment.evidence, problems, context);
  }
}
function validateEffectiveCapabilities(at: string, kind: unknown, value: unknown, attachments: unknown, problems: string[]): void {
  if (!isObject(value)) return;
  if (value.electricRecharge === true && (!Array.isArray(attachments) || !attachments.some(a => isObject(a) && a.id === 'chargeMotor' && a.installed === true))) problems.push(`${at}: capabilities.electricRecharge=true 但未安装已启用的 chargeMotor 附件（能力矛盾）`);
  if (kind === 'SWITCH_FIXED_ROTARY' && (value.rackIn === true || value.rackOut === true)) problems.push(`${at}: 旋转开关不得声明 rackIn/rackOut 能力`);
  if (kind !== 'ACB_DRAWOUT' && (value.manualCharge === true || value.electricRecharge === true || value.closeAtTest === true || value.keyInterlock === true)) problems.push(`${at}: 非抽出式设备不得声明储能、试验位合闸或钥匙联锁能力`);
}
function validateVisual(at: string, value: unknown, kind: unknown, problems: string[], context: ProfileValidationContext): void {
  if (value === undefined) return;
  if (!isObject(value)) { problems.push(`${at}: 必须是对象`); return; }
  const variants: Record<string, string> = { ACB_DRAWOUT: 'mt32', SWITCH_FIXED_ROTARY: 'rotary', ATS_ASCO_BYPASS: 'ats' };
  if (!['mt32','rotary','ats'].includes(String(value.helpVariant)) || (variants[String(kind)] && value.helpVariant !== variants[String(kind)])) problems.push(`${at}.helpVariant: 与设备类型不匹配`);
  if (value.operationEvidenceId !== undefined) {
    if (!isText(value.operationEvidenceId)) problems.push(`${at}.operationEvidenceId: 必须是操作族前缀`);
    else if (context.operationEvidence !== undefined) {
      const index = context.operationEvidence;
      const entries = isObject(index) && Array.isArray(index.operations) ? index.operations : [];
      if (!entries.some(o => isObject(o) && typeof o.operationId === 'string' && o.operationId.startsWith(`${value.operationEvidenceId}.`))) problems.push(`${at}.operationEvidenceId: 未知操作族前缀 ${value.operationEvidenceId}`);
    }
  }
  if (value.assetId !== undefined && (!isText(value.assetId) || !context.assetIds?.has(value.assetId))) problems.push(`${at}.assetId: 缺失视觉资源 ${value.assetId}`);
  if (value.motion !== undefined) {
    if (!isObject(value.motion)) problems.push(`${at}.motion: 必须是对象`);
    else {
      for (const field of ['keyTurnRadians','chargeAngleRadians','chargeDragPixels','rackPullPixels','rotationDegreesPerPixel']) if (typeof value.motion[field] !== 'number' || !Number.isFinite(value.motion[field]) || Number(value.motion[field]) <= 0) problems.push(`${at}.motion.${field}: 必须是有限正数`);
      const depth = value.motion.bodyDepth;
      if (!isObject(depth) || ['CONNECTED','TEST','DISCONNECTED'].some(position => typeof depth[position] !== 'number' || !Number.isFinite(depth[position]) || Number(depth[position]) < 0)) problems.push(`${at}.motion.bodyDepth: 三档位必须是有限非负数`);
      else if (Number(depth.CONNECTED) > Number(depth.TEST) || Number(depth.TEST) > Number(depth.DISCONNECTED)) problems.push(`${at}.motion.bodyDepth: 档位深度顺序错误`);
    }
  }

}
function collectEvidenceProblems(at: string, evidence: unknown, problems: string[], context: ProfileValidationContext): void {
  if (evidence === undefined) return;
  if (!isObject(evidence)) { problems.push(`${at}: 必须是对象`); return; }
  for (const [field, ev] of Object.entries(evidence)) validateEvidence(`${at}.${field}`, ev, problems, context);
}
function validateEvidence(at: string, value: unknown, problems: string[], context: ProfileValidationContext): void {
  if (!isObject(value)) { problems.push(`${at}: 必须是对象`); return; }
  if (!['document','site','teaching'].includes(String(value.source))) problems.push(`${at}: 未知依据来源 "${value.source}"`);
  if (typeof value.verified !== 'boolean') problems.push(`${at}: 缺少 verified 核验状态`);
  if (value.confirmation !== undefined && !['reference','pending','confirmed'].includes(String(value.confirmation))) problems.push(`${at}.confirmation: 非法确认状态`);
  if ((value.confirmation === 'confirmed' && value.verified !== true) || (value.confirmation === 'pending' && value.verified === true)) problems.push(`${at}.confirmation: 与 verified 矛盾`);
  for (const key of ['quote','documentId','documentNumber','revision']) if (value[key] !== undefined && !isText(value[key])) problems.push(`${at}.${key}: 必须是非空文字`);
  if ((value.source === 'site' || value.source === 'teaching') && !isText(value.quote)) problems.push(`${at}: site/teaching 依据必须提供摘要文字`);
  if (value.conditions !== undefined && (!Array.isArray(value.conditions) || value.conditions.some(v => !isText(v)))) problems.push(`${at}.conditions: 必须是文字数组`);
  if (value.page !== undefined) {
    if (value.source !== 'document') problems.push(`${at}: 非资料依据不得填写页码（禁止为摘要编造页码）`);
    if (!Number.isSafeInteger(value.page) || (value.page as number) < 1) problems.push(`${at}.page: 必须是正整数`);
  }
  if (value.range !== undefined) {
    if (value.source !== 'document') problems.push(`${at}: 非资料依据不得填写原文字符范围`);
    if (!Array.isArray(value.range) || value.range.length !== 2 || !value.range.every(v => Number.isSafeInteger(v) && v >= 0) || value.range[1] <= value.range[0]) problems.push(`${at}.range: 必须是合法[start,end)范围`);
  }
  if (context.operationEvidence !== undefined) {
    const index = context.operationEvidence;
    const docs = isObject(index) && Array.isArray(index.documents) ? index.documents : [];
    if (value.source === 'document' && !isText(value.documentId)) problems.push(`${at}.documentId: 资料依据必须引用文档索引`);
    if (value.documentId !== undefined && !docs.some(doc => isObject(doc) && doc.id === value.documentId)) problems.push(`${at}.documentId: 未知资料引用 ${value.documentId}`);
  }
}

/** 校验拓扑设备全部有显式配置覆盖（直接实例或 legacy 映射），返回缺失设备清单 */
export function findUncoveredDevices(topology: TopologyConfig, config: DeviceProfilesConfig): string[] {
  const mapped = new Set(config.instances.map(i => i.id));
  return topology.devices
    .filter(d => !mapped.has(d.id) && !config.legacyTypeMapping[d.type])
    .map(d => d.id);
}

export interface ConfigBundleValidationInput extends ProfileValidationContext {
  topology: TopologyConfig;
  rules?: RulesConfig;
  deviceProfiles?: DeviceProfilesConfig | null;
  scenarios?: Scenario[];
  serviceMap?: unknown;
  fivePrevention?: unknown;
  layout?: unknown;
  diagnostics?: unknown;
  teachingMeasurements?: unknown;
  caseMaterials?: unknown;
  caseMaterialsById?: Record<string,unknown>;
  /** Paths known to exist, supplied by the filesystem/browser resource boundary. */
  resourcePaths?: ReadonlySet<string>;
}

/** Pure assembly validator: it never reads fs, fetches resources, or mutates its input. */
export function validateConfigBundle(bundle: ConfigBundleValidationInput): string[] {
  const problems: string[] = [];
  const topology = bundle.topology;
  if (!isObject(topology) || !Array.isArray(topology.nodes) || !Array.isArray(topology.devices) || !Array.isArray(topology.edges)) return ['topology.v2.json: nodes/devices/edges 必须是数组'];
  if (bundle.diagnostics !== undefined || bundle.scenarios?.some(scenario => scenario.diagnostics?.enabled === true)) problems.push(...validateDiagnosticConfig(bundle.diagnostics, topology, bundle.scenarios, bundle.fivePrevention as FivePreventionConfig | undefined));
  for(const scenario of bundle.scenarios??[]) {
    if(scenario.teachingMeasurements?.enabled) {
      try {validateTeachingMeasurementConfig(bundle.teachingMeasurements,topology);if(!bundle.teachingMeasurements.scenes.some(s=>s.sceneId===scenario.id))problems.push('teachingMeasurements: 缺少课程模型');}catch(e){problems.push(`teachingMeasurements: ${e instanceof Error?e.message:String(e)}`);}
    }
    if(scenario.diagnosticCase) {
      try {const materials=bundle.caseMaterialsById?.[scenario.diagnosticCase.materialsId]??bundle.caseMaterials;validateCaseMaterials(materials);if(materials.id!==scenario.diagnosticCase.materialsId || !Number.isSafeInteger(scenario.diagnosticCase.seed) || scenario.diagnosticCase.seed<0 || scenario.diagnosticCase.completion!=='structured-conclusion')problems.push('caseMaterials: ID或seed错误');}catch(e){problems.push(`caseMaterials: ${e instanceof Error?e.message:String(e)}`);}
    }
    for(const binding of Array.isArray(scenario.diagnostics?.serviceBindings)?scenario.diagnostics.serviceBindings:[]) if(!topology.devices.some(d=>d.id===binding.targetId) || !isObject(bundle.serviceMap) || !Array.isArray(bundle.serviceMap.branches) || !bundle.serviceMap.branches.some((b:unknown)=>isObject(b)&&b.id===binding.serviceId))problems.push('diagnostics.serviceBindings: 未知目标或服务');
  }
  const nodes = indexIds(topology.nodes, 'topology.v2.json.nodes', problems);
  const devices = indexIds(topology.devices, 'topology.v2.json.devices', problems);
  indexIds(topology.edges, 'topology.v2.json.edges', problems);
  try { validateSourceDefinitions(topology); } catch (error: unknown) { problems.push(error instanceof Error ? error.message : String(error)); }
  for (const [id, node] of nodes) if (!['BUS','SOURCE','LINK','ATS_PORT','LOAD'].includes(String(node.type))) problems.push(`topology.v2.json.nodes[${id}].type: 未知节点类型`);
  for (const [id, device] of devices) if (!['ACB_DRAWOUT','ACB_DRAWOUT_WITH_LOTO','SWITCH_FIXED_ROTARY','ATS_ASCO_BYPASS'].includes(String(device.type))) problems.push(`topology.v2.json.devices[${id}].type: 未知设备类型`);

  for (const [index, edge] of topology.edges.entries()) {
    const at = `topology.v2.json.edges[${index}]`;
    if (!isObject(edge)) continue;
    if (!nodes.has(String(edge.from))) problems.push(`${at}.from: 未知节点 ${edge.from}`);
    if (!nodes.has(String(edge.to))) problems.push(`${at}.to: 未知节点 ${edge.to}`);
    if (!isObject(edge.control)) { problems.push(`${at}.control: 缺少控制器`); continue; }
    const device = devices.get(String(edge.control.id));
    if (edge.control.kind === 'safety_isolation') {
      const safety = isObject(bundle.fivePrevention) && Array.isArray(bundle.fivePrevention.isolationDevices) ? bundle.fivePrevention.isolationDevices : [];
      if (!safety.some(value => isObject(value) && value.id === edge.control.id)) problems.push(`${at}.control.id: 未知五防隔离设备 ${edge.control.id}`);
      continue;
    }
    if (!device) problems.push(`${at}.control.id: 未知设备 ${edge.control.id}`);
    const kind: Record<string, string> = { ACB_DRAWOUT: 'breaker', ACB_DRAWOUT_WITH_LOTO: 'breaker', SWITCH_FIXED_ROTARY: 'switch_fixed_rotary', ATS_ASCO_BYPASS: 'ats' };
    if (device && kind[String(device.type)] !== edge.control.kind) problems.push(`${at}.control.kind: 与设备类型不匹配`);
  }
  if (bundle.deviceProfiles) {
    problems.push(...validateDeviceProfiles(bundle.deviceProfiles, bundle).map(p => `device-profiles.json.${p}`));
    for (const [index, instance] of (Array.isArray(bundle.deviceProfiles.instances) ? bundle.deviceProfiles.instances : []).entries()) if (isObject(instance) && !devices.has(String(instance.id))) problems.push(`device-profiles.json.instances[${index}].id: 未知拓扑设备 ${instance.id}`);
    if (!problems.some(p => p.startsWith('device-profiles.json') || p.startsWith('topology.v2.json'))) problems.push(...findUncoveredDevices(topology, bundle.deviceProfiles).map(id => `device-profiles.json: 未覆盖设备 ${id}`));
  }
  if (bundle.operationEvidence !== undefined) problems.push(...validateOperationEvidence(bundle.operationEvidence, bundle.resourcePaths));
  const scenarios = bundle.scenarios ?? [];
  if (bundle.fivePrevention !== undefined && bundle.fivePrevention !== null) {
    problems.push(...validateFivePreventionConfig(bundle.fivePrevention, topology, { scenarios, operationEvidence: bundle.operationEvidence }));
  } else for (const scenario of scenarios) if (scenario?.fivePrevention?.enabled === true) problems.push(`scenario[${scenario.id}].fivePrevention: 明确启用却缺少five-prevention.json`);
  for (const scenario of scenarios) if (scenario?.fivePrevention !== undefined && (!isObject(scenario.fivePrevention) || typeof scenario.fivePrevention.enabled !== 'boolean')) problems.push(`scenario[${scenario.id}].fivePrevention.enabled: 必须是明确布尔值`);
  indexIds(scenarios, 'scenarios', problems);
  for (const scenario of scenarios) {
    if (!isObject(scenario)) continue;
    const at = `scenario[${scenario.id ?? '?'}]`;
    try { validateScenario(scenario, topology, bundle.rules, bundle.fivePrevention); } catch (error: unknown) { problems.push(`${at}: ${error instanceof Error ? error.message : String(error)}`); }
    if (isObject(scenario.parameters)) for (const [key, value] of Object.entries(scenario.parameters)) if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) problems.push(`${at}.parameters.${key}: 必须是有限非负数`);
    const objectives = Array.isArray(scenario.objectives) ? scenario.objectives : [];
    indexIds(objectives, `${at}.objectives`, problems);
    const events = Array.isArray(scenario.events) ? scenario.events : [];
    indexIds(events, `${at}.events`, problems);
    for (const [i, event] of events.entries()) if (isObject(event)) {
      for (const key of ['atMs','afterMs']) if (event[key] !== undefined && (typeof event[key] !== 'number' || !Number.isFinite(event[key]) || event[key] < 0)) problems.push(`${at}.events[${i}].${key}: 非法时间`);
    }
    const procedure = isObject(scenario.procedure) ? scenario.procedure : undefined;
    const steps = procedure && Array.isArray(procedure.steps) ? procedure.steps : [];
    const stepMap = indexIds(steps, `${at}.procedure.steps`, problems);
    validateDependencies(stepMap, 'requiresStepIds', `${at}.procedure.steps`, problems);
    for (const [i, step] of steps.entries()) if (isObject(step) && step.deviceId !== undefined && !devices.has(String(step.deviceId)) && !nodes.has(String(step.deviceId))) problems.push(`${at}.procedure.steps[${i}].deviceId: 未知设备 ${step.deviceId}`);
    const hints = Array.isArray(scenario.scriptHints) ? scenario.scriptHints : [];
    for (const [i, hint] of hints.entries()) {
      if (!isObject(hint)) { problems.push(`${at}.scriptHints[${i}]: 必须是对象`); continue; }
      const subSteps = Array.isArray(hint.subSteps) ? hint.subSteps : [hint];
      for (const [j, sub] of subSteps.entries()) if (isObject(sub)) {
        const sat = `${at}.scriptHints[${i}].subSteps[${j}]`;
        if (sub.device && !devices.has(String(sub.device)) && !nodes.has(String(sub.device)) && !(isObject(bundle.fivePrevention) && Array.isArray(bundle.fivePrevention.devices) && bundle.fivePrevention.devices.some(value => isObject(value) && value.id === sub.device))) problems.push(`${sat}.device: 未知设备或节点 ${sub.device}`);
        if (sub.action === 'SUBMIT_CHECK') {
          const payload = isObject(sub.payload) ? sub.payload : {};
          if (!stepMap.has(String(payload.checkId))) problems.push(`${sat}.payload.checkId: 未知作业步骤 ${payload.checkId}`);
        }
      }
    }
  }
  if (bundle.serviceMap !== undefined && bundle.serviceMap !== null) {
    const service = bundle.serviceMap;
    if (!isObject(service) || !Array.isArray(service.branches)) problems.push('service-map.json.branches: 必须是数组');
    else {
      indexIds(service.branches, 'service-map.json.branches', problems);
      for (const [i, branch] of service.branches.entries()) if (isObject(branch)) {
        const at = `service-map.json.branches[${i}]`;
        if (nodes.get(String(branch.busId))?.type !== 'BUS') problems.push(`${at}.busId: 未知节点 ${branch.busId}`);
        if (branch.switchId !== null && branch.switchId !== undefined && !devices.has(String(branch.switchId))) problems.push(`${at}.switchId: 未知设备 ${branch.switchId}`);
        if (isObject(branch.backup) && nodes.get(String(branch.backup.busId))?.type !== 'BUS') problems.push(`${at}.backup.busId: 未知节点 ${branch.backup.busId}`);
      }
      if (isObject(service.recovery) && (typeof service.recovery.defaultDelayMs !== 'number' || !Number.isFinite(service.recovery.defaultDelayMs) || service.recovery.defaultDelayMs < 0)) problems.push('service-map.json.recovery.defaultDelayMs: 非法时间');
    }
  }
  if (bundle.layout !== undefined) {
    const layout = bundle.layout;
    if (!isObject(layout) || !isObject(layout.cabinets)) problems.push('quadrantLayout.json.cabinets: 必须是对象');
    else {
      const all: unknown[] = [];
      for (const [group, cabinets] of Object.entries(layout.cabinets)) {
        if (!Array.isArray(cabinets)) { problems.push(`quadrantLayout.json.cabinets.${group}: 必须是数组`); continue; }
        all.push(...cabinets);
        for (const [i, cabinet] of cabinets.entries()) if (isObject(cabinet)) {
          const at = `quadrantLayout.json.cabinets.${group}[${i}]`;
          if (nodes.get(String(cabinet.busId))?.type !== 'BUS') problems.push(`${at}.busId: 未知母线 ${cabinet.busId}`);
          // Drawer/filter/capacitor cabinets are explicit display-only legacy assets.
          if (['main','tie','tie_loto','switch','ats'].includes(String(cabinet.type)) && !devices.has(String(cabinet.id))) problems.push(`${at}.id: 未知业务设备 ${cabinet.id}`);
          if (cabinet.deviceId !== undefined && !devices.has(String(cabinet.deviceId))) problems.push(`${at}.deviceId: 未知业务设备 ${cabinet.deviceId}`);
          if (typeof cabinet.dx !== 'number' || !Number.isFinite(cabinet.dx)) problems.push(`${at}.dx: 非法坐标`);
        }
      }
      indexIds(all, 'quadrantLayout.json.cabinets', problems);
    }
  }
  return problems;
}
function indexIds(values: unknown[], at: string, problems: string[], key = 'id'): Map<string, JsonObject> {
  const map = new Map<string, JsonObject>();
  for (const [index, value] of values.entries()) {
    if (!isObject(value) || !isText(value[key])) { problems.push(`${at}[${index}].${key}: 缺少标识`); continue; }
    const id = String(value[key]);
    if (map.has(id)) problems.push(`${at}[${index}].${key}: 重复ID ${id}`);
    map.set(id, value);
  }
  return map;
}
function validateDependencies(map: Map<string, JsonObject>, key: string, at: string, problems: string[]): void {
  const visited = new Set<string>(); const active = new Set<string>();
  const visit = (id: string): void => {
    if (active.has(id)) { problems.push(`${at}[${id}].${key}: 依赖环`); return; }
    if (visited.has(id)) return;
    active.add(id);
    const value = map.get(id)?.[key];
    if (value !== undefined && !Array.isArray(value)) problems.push(`${at}[${id}].${key}: 必须是数组`);
    for (const dependency of Array.isArray(value) ? value : []) {
      if (!isText(dependency) || !map.has(dependency)) problems.push(`${at}[${id}].${key}: 未知步骤 ${dependency}`);
      else visit(dependency);
    }
    active.delete(id); visited.add(id);
  };
  for (const id of map.keys()) visit(id);
}

export function validateOperationEvidence(value: unknown, resourcePaths?: ReadonlySet<string>): string[] {
  const problems: string[] = []; const at = 'device-operation-evidence.json';
  if (!isObject(value)) return [`${at}: 必须是对象`];
  if (value.schemaVersion !== 1 || !isText(value.version)) problems.push(`${at}: schemaVersion/version 非法`);
  for (const key of ['documents','operations','photoRegions','fieldEvidence']) if (!Array.isArray(value[key])) problems.push(`${at}.${key}: 必须是数组`);
  const docs = indexIds(Array.isArray(value.documents) ? value.documents : [], `${at}.documents`, problems);
  const photos = indexIds(Array.isArray(value.photoRegions) ? value.photoRegions : [], `${at}.photoRegions`, problems);
  const operations = indexIds(Array.isArray(value.operations) ? value.operations : [], `${at}.operations`, problems, 'operationId');
  indexIds(Array.isArray(value.fieldEvidence) ? value.fieldEvidence : [], `${at}.fieldEvidence`, problems, 'fieldId');
  for (const [id, doc] of docs) {
    if (!isText(doc.path) && doc.availability !== 'unavailable-body') problems.push(`${at}.documents[${id}].path: 缺少资料路径`);
    else if (resourcePaths && isText(doc.path) && doc.availability === 'local-read' && !resourcePaths.has(doc.path)) problems.push(`${at}.documents[${id}].path: 缺失资源 ${doc.path}`);
    if (doc.sha256 !== undefined && doc.sha256 !== null && (typeof doc.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(doc.sha256))) problems.push(`${at}.documents[${id}].sha256: 非法摘要`);
  }
  for (const [id, photo] of photos) if (!docs.has(String(photo.documentId))) problems.push(`${at}.photoRegions[${id}].documentId: 未知资料引用 ${photo.documentId}`);
  for (const [id, operation] of operations) {
    for (const photo of Array.isArray(operation.photoRegionIds) ? operation.photoRegionIds : []) if (!photos.has(String(photo))) problems.push(`${at}.operations[${id}].photoRegionIds: 未知照片区域 ${photo}`);
    for (const ref of Array.isArray(operation.evidenceRefs) ? operation.evidenceRefs : []) if (!isObject(ref) || !docs.has(String(ref.documentId))) problems.push(`${at}.operations[${id}].evidenceRefs: 未知资料引用`);
  }
  for (const field of Array.isArray(value.fieldEvidence) ? value.fieldEvidence : []) if (isObject(field) && isObject(field.reference)) {
    if (field.reference.sourceDocumentId !== undefined && !docs.has(String(field.reference.sourceDocumentId))) problems.push(`${at}.fieldEvidence[${field.fieldId}].reference.sourceDocumentId: 未知资料引用`);
    if (field.reference.photoRegionId !== undefined && !photos.has(String(field.reference.photoRegionId))) problems.push(`${at}.fieldEvidence[${field.fieldId}].reference.photoRegionId: 未知照片区域`);
  }
  return problems;
}

/** Course definitions are canonical; scriptHints remain a compatibility display projection. */
export function validateCourseAndScoring(scenario: Scenario, topology: TopologyConfig, rules?: RulesConfig, fivePrevention?: unknown): string[] {
  const problems: string[] = []; const at = `scenario[${scenario.id}]`;
  const devices = new Set(topology.devices.map(d => d.id)); const nodes = new Set(topology.nodes.map(n => n.id));
  const checks = new Set(scenario.procedure?.steps.map(step => step.id) ?? []);
  const objectives = new Set(scenario.objectives?.map(objective => objective.id) ?? []);
  const safety = isObject(fivePrevention) ? fivePrevention : undefined;
  const safetyRules = safety ? [...(Array.isArray(safety.rules) ? safety.rules : []), ...(Array.isArray(safety.sourceConflictRules) ? safety.sourceConflictRules : [])].filter(isObject).map(rule => String(rule.id)) : [];
  const ruleIds = rules ? new Set([...rules.rules.map(rule => rule.id), 'G_MULTI_SOURCE', ...safetyRules]) : undefined;
  for (const [index, violation] of (scenario.scoring?.violations ?? []).entries()) if (!isObject(violation) || !isText(violation.ruleId) || (ruleIds && !ruleIds.has(violation.ruleId)) || (violation.penalty !== undefined && (typeof violation.penalty !== 'number' || !Number.isFinite(violation.penalty) || violation.penalty < 0))) problems.push(`${at}.scoring.violations[${index}]: 未知规则或非法扣分`);
  if (scenario.generatorPolicy) for (const key of ['startDelayMs','readyDelayMs','failStartAttempts','failReadyAttempts'] as const) {
    const value = scenario.generatorPolicy[key];
    if (value !== undefined && (!Number.isFinite(value) || value < 0 || (key.endsWith('Attempts') && !Number.isSafeInteger(value)))) problems.push(`${at}.generatorPolicy.${key}: 非法延时或次数`);
  }

  for (const key of ['startScore','passScore']) {
    const value = scenario.scoring?.[key as 'startScore' | 'passScore'];
    if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value) || value < 0)) problems.push(`${at}.scoring.${key}: 必须是有限非负数`);
  }
  for (const [category, value] of Object.entries(scenario.scoring?.categoryPenaltyCaps ?? {})) if (!['mechanical','interlock','procedure','teaching','system'].includes(category) || !Number.isFinite(value) || value < 0) problems.push(`${at}.scoring.categoryPenaltyCaps.${category}: 非法类别或上限`);
  for (const [key, allowed] of [['requiredCheckIds', checks], ['requiredObjectiveIds', objectives], ['criticalRuleIds', ruleIds]] as const) {
    const refs = scenario.scoring?.[key];
    if (refs !== undefined && (!Array.isArray(refs) || new Set(refs).size !== refs.length)) problems.push(`${at}.scoring.${key}: 必须是唯一引用数组`);
    for (const ref of Array.isArray(refs) ? refs : []) if (typeof ref !== 'string' || (allowed && !allowed.has(ref))) problems.push(`${at}.scoring.${key}: 未知引用 ${ref}`);
  }
  const condition = (value: unknown, path: string): void => {
    if (!isObject(value)) { problems.push(`${path}: 必须是条件对象`); return; }
    if (value.target === 'teaching' || value.target === 'case') {
      if(typeof value.id!=='string' || !value.id.trim() || !isObject(value.expect) || !Object.keys(value.expect).length) problems.push(`${path}: 教学测点和条件必需`);
      if(value.target==='teaching' && isObject(value.expect)) {
        // Match TeachingMeasurementRuntime.getModelFields; a misspelled fact must not silently wait forever.
        const numeric=new Set(['simTime','observationAgeMs','historyUsed','historyLimit','historyReserved','observationCount','lastObservationTime','readingValue']);
        const counts=new Set(['historyUsed','historyLimit','historyReserved','observationCount']);
        const bool=new Set(['cooling','stable','localDeviceFaultActive','restartReady','withinTeachingRange']);
        const enums:Record<string,unknown[]>={readingQuality:['VALID','UNKNOWN','FAILED','STALE'],loadResponseStatus:['HOLDING','DROPPED','PENDING_MANUAL_RESTART','UNKNOWN'],normalBoundarySource:['DECLARED_PROFILE','LEGACY_VIRTUAL_COMPATIBILITY_DEFAULT'],currentComparisonMode:['NOT_CURRENT_OUTPUT','DECLARED_IMBALANCE','MODEL_ENVELOPE_ONLY','LEGACY_NOT_ASSESSED']};
        for(const [field,expected] of Object.entries(value.expect)) {
          const at=`${path}.expect.${field}`;
          if(numeric.has(field)) {
            const validNumber=(n:unknown)=>typeof n==='number'&&Number.isFinite(n)&&(!counts.has(field)||(Number.isSafeInteger(n)&&n>=0));
            if(isObject(expected)) {
              if(!Object.keys(expected).length || Object.entries(expected).some(([key,bound])=>!['gte','lte'].includes(key)||!validNumber(bound)) || typeof expected.gte==='number'&&typeof expected.lte==='number'&&expected.gte>expected.lte) problems.push(`${at}: 必须是合法有限数值范围`);
            } else if(!(field==='readingValue'&&expected===null)&&!validNumber(expected))problems.push(`${at}: 非法有限数值`);
          } else if(bool.has(field)) {if(typeof expected!=='boolean')problems.push(`${at}: 必须是布尔值`);}
          else if(enums[field]) {if(!enums[field].includes(expected))problems.push(`${at}: 非法教学状态`);}
          else if(field==='selectedSetting') {if(!isText(expected))problems.push(`${at}: 必须是非空设置标识`);}
          else problems.push(`${at}: 未知教学字段`);
        }
      }
      return;
    }
    if (value.target === 'diagnostic') {
      if (!devices.has(String(value.id))) problems.push(`${path}.id: 未知诊断设备 ${value.id}`);
      if (!isObject(value.expect) || !Object.keys(value.expect).length) problems.push(`${path}.expect: 必须是非空诊断条件`);
      else for (const [field, expected] of Object.entries(value.expect)) {
        if (!['observationCount','diagnosisCount','maintenanceDiagnosisId','supportedDiagnosis','maintenanceCompleted','verified','validEvidenceCount','endpoint'].includes(field)) problems.push(`${path}.expect.${field}: 未知诊断字段`);
        if (['supportedDiagnosis','maintenanceCompleted','verified'].includes(field) && typeof expected !== 'boolean') problems.push(`${path}.expect.${field}: 必须是布尔值`);
        if (['validEvidenceCount','diagnosisCount','observationCount'].includes(field) && (!Number.isSafeInteger(expected) || Number(expected) < 0)) problems.push(`${path}.expect.${field}: 必须是非负整数`);
        if (field === 'endpoint' && !['DEVICE_READY','SERVICE_RESTORED','SAFE_HANDOFF','SAFE_STOP','NORMAL_OBSERVED'].includes(String(expected))) problems.push(`${path}.expect.${field}: 非法诊断终点`);
      }
      return;
    }
    if (value.target === 'safety') {
      const kinds: Record<string,string> = { isolation:'isolationDevices',earthing:'earthingDevices',portableEarth:'portableEarths',compartment:'compartments',key:'keys',tool:'voltageTools',voltageTest:'regions',verification:'devices',permit:'devices',region:'regions' };
      const fieldSets: Record<string,string[]> = {
        isolation:['position','auxiliaryPosition','jammed','revision'],earthing:['position','auxiliaryPosition','handle','handleOwnerId','jammed','revision'],
        portableEarth:['groundEnd','L1','L2','L3','N','allDisconnected','ownerId','workId'],compartment:['door','locked','occupantIds','occupancyCount','inside','shutter'],
        key:['position','location','held','lost'],tool:['condition','ownerId','regionId','preCheck','postCheck','revision','retiredAt','replacedByToolId'],
        voltageTest:['valid','status','phaseResults.L1','phaseResults.L2','phaseResults.L3','phaseResults.N','preCheck','postCheck'],
        verification:['verified'],permit:['active'],region:['voltage','grounded','groundedBy','dangerousOverlap','revision'],
      };
      if (scenario.fivePrevention?.enabled !== true || !safety) problems.push(`${path}: 五防条件要求启用课程和正式定义`);
      const kind=String(value.kind), rawEntries=safety?.[kinds[kind]];
      const entries: unknown[] = Array.isArray(rawEntries) ? rawEntries : [];
      if (!kinds[kind]) problems.push(`${path}.kind: 未知五防条件类别`);
      const target=entries.find((entry:unknown)=>isObject(entry)&&entry.id===value.id);
      if (!isText(value.id) || !target) problems.push(`${path}.id: 未知五防对象 ${value.id}`);
      const scope=scenario.fivePrevention;
      if (scope?.enabled && target && ((['region','voltageTest'].includes(kind)&&!scope.regionIds.includes(String(value.id)))||(['verification','permit'].includes(kind)&&!scope.deviceIds.includes(String(value.id)))||(['isolation','earthing','compartment'].includes(kind)&&isObject(target)&&!scope.deviceIds.includes(String(target.deviceId))))) problems.push(`${path}.id: 未启用的五防对象`);
      if (!isObject(value.expect) || !Object.keys(value.expect).length) problems.push(`${path}.expect: 必须是非空安全条件`);
      else for(const [field,expected] of Object.entries(value.expect)) {
        if(!fieldSets[kind]?.includes(field)) problems.push(`${path}.expect.${field}: 未知安全状态字段`);
        if(['valid','verified','active','held','inside','lost','jammed','allDisconnected','grounded','dangerousOverlap'].includes(field)&&typeof expected!=='boolean') problems.push(`${path}.expect.${field}: 必须是布尔值`);
        if(field==='occupancyCount'&&(!Number.isSafeInteger(expected)||Number(expected)<0)) problems.push(`${path}.expect.${field}: 必须是非负整数`);
        const allowed:Record<string,unknown[]>={handle:['STOWED','INSERTED','TURNING','UNKNOWN'],voltage:['LIVE','DEAD','UNKNOWN'],groundEnd:['CONNECTED','DISCONNECTED','UNKNOWN'],L1:['CONNECTED','DISCONNECTED','UNKNOWN'],L2:['CONNECTED','DISCONNECTED','UNKNOWN'],L3:['CONNECTED','DISCONNECTED','UNKNOWN'],N:['CONNECTED','DISCONNECTED','UNKNOWN'],door:['OPEN','CLOSED','MOVING','UNKNOWN'],shutter:['OPEN','CLOSED','UNKNOWN'],locked:[true,false,'UNKNOWN'],preCheck:['PASSED','FAILED','NOT_DONE'],postCheck:['PASSED','FAILED','NOT_DONE'],condition:['SERVICEABLE','FAULTED','UNKNOWN'],status:['IN_PROGRESS','VALID','LIVE','UNKNOWN','FAILED','STALE'],'phaseResults.L1':['LIVE','DEAD','UNKNOWN'],'phaseResults.L2':['LIVE','DEAD','UNKNOWN'],'phaseResults.L3':['LIVE','DEAD','UNKNOWN'],'phaseResults.N':['LIVE','DEAD','UNKNOWN']};
        if(field==='position'||field==='auxiliaryPosition') allowed[field]=kind==='key'?['LOCKED','RELEASED','UNKNOWN']:kind==='earthing'?['OPEN','CLOSED','MOVING','UNKNOWN']:['OPEN','CLOSED','INTERMEDIATE','MOVING','UNKNOWN'];
        if(allowed[field]&&!allowed[field].includes(expected)) problems.push(`${path}.expect.${field}: 非法安全状态值`);
      }
      return;
    }
    if (value.target === 'check') { if (!checks.has(String(value.id))) problems.push(`${path}.id: 未知检查 ${value.id}`); return; }
    if (value.target === 'service') { if (!isText(value.id)) problems.push(`${path}.id: 缺少服务目标`); }
    else if (value.target === 'device' || value.target === 'node' || value.target === 'cabinet') {
      if (!(value.target === 'node' ? nodes : devices).has(String(value.id))) problems.push(`${path}.id: 未知${value.target} ${value.id}`);
    } else if (value.target === 'key') {
      if (!topology.keys?.some(key => key.keyId === value.id)) problems.push(`${path}.id: 未知钥匙 ${value.id}`);
    } else if (!['generator','sources'].includes(String(value.target))) problems.push(`${path}.target: 未知条件目标`);
    if (!isObject(value.expect) || !Object.keys(value.expect).length) problems.push(`${path}.expect: 必须是非空状态条件`);
    else {
      const known: Record<string, Set<string>> = {
        cabinet:new Set(['auxiliaryPower','battery','indicatorTest','door']),
        device: new Set(['control_mode','contact','pos','tag_LOTO','keySlot','spring_energy','charged','trip_state','protection_indication','selectedSource','mode','contacts.OUTPUT_ISOLATOR','position_contacts.CE','position_contacts.CT','position_contacts.CD']),
        service: new Set(['status','running','powerAvailable','canConfirm','canRestart']),
        node: new Set(['energized','source','activePath','conflict','voltage']), key: new Set(['location','keyId']),
        generator: new Set(['running','ready','phase']), sources: new Set(['utilityA_ok','utilityB_ok','gen.ready','gen.running', ...((topology.sources ?? []).flatMap(source => source.availability.kind === 'utility' ? [source.availability.field] : []))]),
      };
      for (const field of Object.keys(value.expect)) if (!known[String(value.target)]?.has(field)) problems.push(`${path}.expect.${field}: 未知状态字段`);
      if(value.target==='generator')for(const [field,expected] of Object.entries(value.expect)){if(field==='phase'&&(typeof expected!=='string'||!['STOPPED','STARTING','RUNNING_NOT_READY','READY','FAILED'].includes(expected)))problems.push(`${path}.expect.phase: 非法发电机阶段`);if(['running','ready'].includes(field)&&typeof expected!=='boolean')problems.push(`${path}.expect.${field}: 必须是布尔值`);}
    }
  };
  for (const step of scenario.procedure?.steps ?? []) {
    if (step.expect && step.deviceId) condition({ target: nodes.has(step.deviceId) ? 'node' : 'device', id: step.deviceId, expect: step.expect }, `${at}.procedure.steps[${step.id}]`);
    for (const [index, dependency] of (step.evidenceDependencies ?? []).entries()) {
      const path = `${at}.procedure.steps[${step.id}].evidenceDependencies[${index}]`;
      if (!dependency || !['device','node','sources','generator'].includes(dependency.target) || !Array.isArray(dependency.fields) || !dependency.fields.length || dependency.fields.some(field => typeof field !== 'string' || !field.trim())) problems.push(`${path}: 非法依赖`);
      else if ((dependency.target === 'device' && !devices.has(dependency.id ?? '')) || (dependency.target === 'node' && !nodes.has(dependency.id ?? ''))) problems.push(`${path}.id: 未知依赖目标`);
    }
  }
  if (!scenario.course) return problems;
  const course = scenario.course;
  if (course.version !== 1 || !isText(course.id) || !Array.isArray(course.steps)) return [...problems, `${at}.course: 非法课程结构`];
  const steps = indexIds(course.steps, `${at}.course.steps`, problems);
  validateDependencies(steps, 'requiresStepIds', `${at}.course.steps`, problems);
  const instructionIds = new Set<string>();
  for (const step of course.steps) {
    const path = `${at}.course.steps[${step.id}]`;
    if (!isText(step.title) || !isText(step.hint) || !step.source || !['teaching','document'].includes(step.source.kind) || !isText(step.source.reference)) problems.push(`${path}: 缺少标题、提示或来源标识`);
    if (!Array.isArray(step.instructions)) { problems.push(`${path}.instructions: 必须是数组`); continue; }
    for (const [index, instruction] of step.instructions.entries()) {
      const iat = `${path}.instructions[${index}]`;
      if (!isText(instruction.id) || instructionIds.has(instruction.id)) problems.push(`${iat}.id: 缺失或重复`);
      instructionIds.add(instruction.id);
      if (instruction.input) {
        if (!['COMMAND','SUBMIT_CHECK','NOTIFY','START_GENERATOR','SERVICE_CONFIRM','SERVICE_RESTART','DIAGNOSTIC','CASE_DIAGNOSTIC','TEACHING_OBSERVE','TEACHING_SETTING','ADVANCE_TIME'].includes(instruction.input.kind)) problems.push(`${iat}.input.kind: 课程不能替代会话控制或教员注入`);
        try { validateEventEnvelope({ protocolVersion: 1, sessionId: 'validation', eventId: instruction.id, sequence: 1, simTimeMs: 0, configVersion: 'validation', configDigest: '0'.repeat(64), operator: 'SCRIPT', origin: 'EXTERNAL', event: instruction.input }); }
        catch (error: unknown) { problems.push(`${iat}.input: ${error instanceof Error ? error.message : String(error)}`); }
      }
      if (!Array.isArray(instruction.until)) problems.push(`${iat}.until: 必须是数组`);
      else instruction.until.forEach((item, n) => condition(item, `${iat}.until[${n}]`));
      if (!instruction.input && !instruction.until?.length) problems.push(`${iat}: 等待指令缺少条件`);
    }
    for (const [index, group] of (step.equivalentCompletion ?? []).entries()) {
      if (!Array.isArray(group) || !group.length) problems.push(`${path}.equivalentCompletion[${index}]: 替代路径必须有完成条件`);
      else group.forEach((item, n) => condition(item, `${path}.equivalentCompletion[${index}][${n}]`));
    }
  }
  for (const [index, hint] of scenario.scriptHints.entries()) if (!hint.courseStepId || !steps.has(hint.courseStepId)) problems.push(`${at}.scriptHints[${index}].courseStepId: 提示未关联真实课程步骤`);
  for (const [index, objective] of scenario.objectives.entries()) if (!objective.courseStepId || !steps.has(objective.courseStepId)) problems.push(`${at}.objectives[${index}].courseStepId: 未关联课程步骤`);
  return problems;
}

function validateMechanism(at: string, value: unknown, partial: boolean, problems: string[]): void {
  if (value === undefined) return;
  if (!isObject(value)) { problems.push(`${at}: 必须是对象`); return; }
  for (const field of ['chargeStrokes','rackStageDegrees','engageThreshold']) {
    if (partial && value[field] === undefined) continue;
    if (typeof value[field] !== 'number' || !Number.isFinite(value[field]) || Number(value[field]) <= 0 || (field === 'chargeStrokes' && !Number.isSafeInteger(value[field]))) problems.push(`${at}.${field}: 必须是有限正数（次数为整数）`);
  }
  for (const field of Object.keys(value)) if (!['chargeStrokes','rackStageDegrees','engageThreshold'].includes(field)) problems.push(`${at}.${field}: 未知机构参数`);
}
