/**
 * Scenario runtime validation (P1-15)
 * 场景在装配期做结构与引用校验：目标类型、设备/节点引用、事件延时参数。
 * 校验失败抛出含场景 id 与字段路径的错误（fail-fast），不允许带病运行。
 */

import { DeviceCapabilities, DeviceProfilesConfig, FieldEvidence, Scenario, TopologyConfig } from '../types';

const KNOWN_OBJECTIVE_TYPES = ['NODE_ENERGIZED', 'NO_RULE_VIOLATION', 'DEVICE_STATE'];
const KNOWN_EVENT_TYPES = ['SOURCE_CHANGE', 'GEN_READY', 'EXTERNAL_TRIGGER', 'GEN_STOP'];

export function validateScenario(scenario: Scenario, topology: TopologyConfig): void {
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
    for (const e of scenario.events) {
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
export function validateDeviceProfiles(config: DeviceProfilesConfig): string[] {
  const problems: string[] = [];

  if (!Array.isArray(config.behaviors) || config.behaviors.length === 0) {
    problems.push('behaviors: 至少需要一个行为配置');
    return problems;
  }
  if (!Array.isArray(config.instances)) {
    problems.push('instances: 必须是数组');
    return problems;
  }

  const behaviorIds = new Set<string>();
  for (const b of config.behaviors) {
    const at = `behaviors[${b.id ?? '(缺id)'}]`;
    if (!b.id) { problems.push(`${at}: 缺少 id`); continue; }
    if (behaviorIds.has(b.id)) { problems.push(`${at}: 重复的行为配置 id`); continue; }
    behaviorIds.add(b.id);
    if (!KNOWN_KINDS.includes(b.kind)) problems.push(`${at}: 未知设备类型 "${b.kind}"`);
    if (!b.version) problems.push(`${at}: 缺少 version`);
    if (!b.title) problems.push(`${at}: 缺少 title`);
    if (typeof b.teaching !== 'boolean') problems.push(`${at}: 缺少 teaching 标识`);

    const caps = b.capabilities ?? {} as Partial<DeviceCapabilities>;
    for (const key of ['rackIn', 'rackOut', 'manualCharge', 'electricRecharge', 'closeAtTest', 'loto', 'keyInterlock'] as const) {
      if (typeof caps[key] !== 'boolean') problems.push(`${at}.capabilities: 缺少 ${key}`);
    }
    // 能力矛盾：电动再储能必须安装储能电机附件
    if (caps.electricRecharge === true) {
      const motor = (b.attachments ?? []).find(a => a.id === 'chargeMotor');
      if (!motor || motor.installed !== true) {
        problems.push(`${at}: capabilities.electricRecharge=true 但未安装已启用的 chargeMotor 附件（能力矛盾）`);
      }
    }
    // 旋转开关不应具备摇架能力
    if (b.kind === 'SWITCH_FIXED_ROTARY' && (caps.rackIn === true || caps.rackOut === true)) {
      problems.push(`${at}: 旋转开关不得声明 rackIn/rackOut 能力`);
    }

    const attachmentIds = new Set<string>();
    for (const att of b.attachments ?? []) {
      if (!att.id) { problems.push(`${at}.attachments: 缺少 id`); continue; }
      if (attachmentIds.has(att.id)) problems.push(`${at}.attachments["${att.id}"]: 重复附件`);
      attachmentIds.add(att.id);
      if (typeof att.installed !== 'boolean') problems.push(`${at}.attachments["${att.id}"]: 缺少 installed`);
    }

    collectEvidenceProblems(`${at}.evidence`, b.evidence, problems);
  }

  const instanceIds = new Set<string>();
  for (const inst of config.instances) {
    const at = `instances[${inst.id ?? '(缺id)'}]`;
    if (!inst.id) { problems.push(`${at}: 缺少 id`); continue; }
    if (instanceIds.has(inst.id)) { problems.push(`${at}: 重复的设备实例 id`); continue; }
    instanceIds.add(inst.id);
    if (!inst.profileId) { problems.push(`${at}: 缺少 profileId`); continue; }
    if (!behaviorIds.has(inst.profileId)) {
      problems.push(`${at}: 引用了不存在的行为配置 "${inst.profileId}"`);
    }
    collectEvidenceProblems(`${at}.evidence`, inst.evidence, problems);
  }

  for (const [legacy, target] of Object.entries(config.legacyTypeMapping ?? {})) {
    if (!behaviorIds.has(target)) {
      problems.push(`legacyTypeMapping["${legacy}"]: 指向不存在的行为配置 "${target}"`);
    }
  }

  return problems;
}

function collectEvidenceProblems(
  at: string,
  evidence: Record<string, FieldEvidence> | undefined,
  problems: string[]
): void {
  for (const [field, ev] of Object.entries(evidence ?? {})) {
    const eat = `${at}.${field}`;
    if (!['document', 'site', 'teaching'].includes(ev.source)) {
      problems.push(`${eat}: 未知依据来源 "${ev.source}"`);
      continue;
    }
    if (ev.page !== undefined && ev.source !== 'document') {
      problems.push(`${eat}: 非资料依据不得填写页码（禁止为摘要编造页码）`);
    }
    if (ev.range !== undefined && ev.source !== 'document') {
      problems.push(`${eat}: 非资料依据不得填写原文字符范围`);
    }
    if ((ev.source === 'site' || ev.source === 'teaching') && !ev.quote) {
      problems.push(`${eat}: site/teaching 依据必须提供摘要文字`);
    }
    if (typeof ev.verified !== 'boolean') {
      problems.push(`${eat}: 缺少 verified 核验状态`);
    }
  }
}

/** 校验拓扑设备全部有显式配置覆盖（直接实例或 legacy 映射），返回缺失设备清单 */
export function findUncoveredDevices(topology: TopologyConfig, config: DeviceProfilesConfig): string[] {
  const mapped = new Set(config.instances.map(i => i.id));
  return topology.devices
    .filter(d => !mapped.has(d.id) && !config.legacyTypeMapping[d.type])
    .map(d => d.id);
}
