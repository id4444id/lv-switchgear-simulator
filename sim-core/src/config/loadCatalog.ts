import type { CircuitConfig, LoadsConfig, RedundancyConfig, LoadSheddingConfig, TopologyConfig } from '../types';

export interface LoadCatalog { loads: LoadsConfig; redundancy: RedundancyConfig; shedding: LoadSheddingConfig }
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && !!value.trim();

/** Validate untrusted JSON before managers dereference it; OCR identity is not site confirmation. */
export function validateLoadCatalog(catalog: LoadCatalog, topology?: TopologyConfig,
  services?: { branches: Array<{ loadId: string; busId: string }> }): string[] {
  const errors: string[] = [], byId = new Map<string, CircuitConfig>();
  if (!object(catalog) || !object(catalog.loads) || !object(catalog.loads.panels)
    || !object(catalog.redundancy) || !Array.isArray(catalog.redundancy.pairs)
    || !object(catalog.shedding) || !Array.isArray(catalog.shedding.profiles)) return ['loadCatalog: 负荷/备用/减载目录结构损坏'];
  for (const [panelId, panel] of Object.entries(catalog.loads.panels)) {
    const path = `loads.v3.json.panels.${panelId}`;
    if (!text(panelId) || !object(panel)) { errors.push(`${path}: 馈线屏必须是有标识的对象`); continue; }
    if (!text(panel.busId) || (topology && !topology.nodes.some(n => n.id === panel.busId && n.type === 'BUS'))) errors.push(`${path}.busId: 缺失或未知母线`);
    if (!Array.isArray(panel.circuits)) { errors.push(`${path}.circuits: 必须是数组`); continue; }
    const circuitIds = new Set<string>();
    for (const [index, raw] of panel.circuits.entries()) {
      const field = `${path}.circuits[${index}]`;
      if (!object(raw)) { errors.push(`${field}: 回路必须是对象`); continue; }
      const circuit = raw as unknown as CircuitConfig;
      if (!text(circuit.circuitId) || circuitIds.has(circuit.circuitId)) errors.push(`${field}.circuitId: 缺失或屏内重复`);
      else circuitIds.add(circuit.circuitId);
      if (!text(circuit.loadId) || byId.has(circuit.loadId)) errors.push(`${field}.loadId: 缺失或重复`);
      else byId.set(circuit.loadId, circuit);
      if (!text(circuit.name)) errors.push(`${field}.name: 缺少负荷名称`);
      if (circuit.panelId !== panelId || circuit.busId !== panel.busId) errors.push(`${field}: 馈线屏/母线归属不一致`);
      if (!['document', 'teaching'].includes(circuit.origin ?? '') || !text(circuit.evidence)) errors.push(`${field}: 缺少资料身份与文字来源`);
      if (!['L0', 'L1', 'L2'].includes(circuit.tier)) errors.push(`${field}.tier: 无效负荷级别`);
      if (circuit.nodeId !== undefined && (!text(circuit.nodeId) || (topology && !topology.nodes.some(n => n.id === circuit.nodeId && n.type === 'LOAD')))) errors.push(`${field}.nodeId: 必须引用明确的LOAD节点`);
      if (circuit.switchIds !== undefined && (!Array.isArray(circuit.switchIds) || circuit.switchIds.some(id => !text(id) || (topology && !topology.devices.some(d => d.id === id))) || new Set(circuit.switchIds).size !== circuit.switchIds.length)) errors.push(`${field}.switchIds: 必须为不重复的有效设备列表`);
    }
  }
  for (const [index, pair] of catalog.redundancy.pairs.entries()) {
    if (!object(pair)) { errors.push(`redundancy_map.json.pairs[${index}]: 备用关系必须是对象`); continue; }
    for (const key of ['main', 'backup'] as const) {
      const ref = pair[key];
      if (!object(ref)) { errors.push(`redundancy_map.json.pairs[${index}].${key}: 缺少回路引用`); continue; }
      const circuit = byId.get(String(ref.loadId ?? ''));
      if (!circuit || circuit.panelId !== ref.panelId || circuit.circuitId !== ref.circuitId) errors.push(`redundancy_map.json.pairs[${index}].${key}: 负荷引用不一致`);
    }
  }
  if (services !== undefined && (!object(services) || !Array.isArray(services.branches))) errors.push('service-map.json.branches: 必须是数组');
  else for (const [index, branch] of (services?.branches ?? []).entries()) {
    if (!object(branch)) { errors.push(`service-map.json.branches[${index}]: 必须是对象`); continue; }
    const circuit = byId.get(String(branch.loadId));
    if (!circuit || circuit.busId !== branch.busId) errors.push(`service-map.json.branches[${index}]: 负荷/母线引用不一致`);
  }
  const profileIds = new Set<string>();
  for (const [index, profile] of catalog.shedding.profiles.entries()) {
    const path = `load_shedding_profiles.json.profiles[${index}]`;
    if (!object(profile) || !text(profile.id) || profileIds.has(profile.id)) { errors.push(`${path}.id: 缺失或重复策略标识`); continue; }
    profileIds.add(profile.id);
    if (!Array.isArray(profile.strategy) || profile.strategy.some(s => !object(s) || !['L0','L1','L2'].includes(String(s.tier)) || !['KEEP','SUGGEST_OPEN'].includes(String(s.action)))) errors.push(`${path}.strategy: 策略无效`);
  }
  return errors;
}
