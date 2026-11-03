/**
 * Scenario runtime validation (P1-15)
 * 场景在装配期做结构与引用校验：目标类型、设备/节点引用、事件延时参数。
 * 校验失败抛出含场景 id 与字段路径的错误（fail-fast），不允许带病运行。
 */

import { Scenario, TopologyConfig } from '../types';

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
