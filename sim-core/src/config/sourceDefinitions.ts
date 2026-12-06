import type { SourceDefinition, TopologyConfig } from '../types';

/** No node-name fallback: an unconfigured source must never silently disappear. */
export function validateSourceDefinitions(topology: TopologyConfig): SourceDefinition[] {
  const definitions = topology.sources ?? [];
  if (!Array.isArray(definitions)) throw new Error('topology.sources: 必须是数组');
  const ids = new Set<string>();
  const nodes = new Set<string>();
  for (const [index, source] of definitions.entries()) {
    const path = `topology.sources[${index}]`;
    if (!source || typeof source.id !== 'string' || !source.id.trim() || source.id === 'NONE' || ids.has(source.id)) {
      throw new Error(`${path}.id: 空白、保留或重复的电源标识`);
    }
    if (!topology.nodes.some(node => node.id === source.nodeId && node.type === 'SOURCE') || nodes.has(source.nodeId)) {
      throw new Error(`${path}.nodeId: 必须唯一引用 SOURCE 节点`);
    }
    const availability = source.availability;
    if (!availability || !['utility', 'generator', 'always'].includes(availability.kind)) {
      throw new Error(`${path}.availability.kind: 未知启用条件`);
    }
    if (availability.kind === 'utility' && (typeof availability.field !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*$/.test(availability.field) || ['gen', 'constructor', 'prototype', '__proto__'].includes(availability.field))) {
      throw new Error(`${path}.availability.field: 必须为供电布尔字段`);
    }
    ids.add(source.id);
    nodes.add(source.nodeId);
  }
  for (const node of topology.nodes) {
    if (node.type === 'SOURCE' && !nodes.has(node.id)) throw new Error(`topology.sources: SOURCE ${node.id} 缺少电源定义`);
  }
  for (const [index, rule] of (topology.conflictRules ?? []).entries()) {
    if (!rule.ruleId || !Array.isArray(rule.sources) || new Set(rule.sources).size < 2 || rule.sources.some(id => !ids.has(id))) {
      throw new Error(`topology.conflictRules[${index}]: 无效的电源组合或规则标识`);
    }
  }
  return definitions;
}
