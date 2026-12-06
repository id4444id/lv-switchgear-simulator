import { virtualDiagnosticOverrideError } from './virtualDiagnosticProfileOverrides';
import type { Scenario, TopologyConfig, FivePreventionConfig } from '../types';
import type { MeasurementPointDefinition, DiagnosisRule, MaintenanceDefinition } from '../types/Diagnostics';
export interface DiagnosticTemplateConfig {
  id: string; title: string; scenarioId: string | null; capabilities: string[]; sourceIds: string[];
  status: string; assessmentReady: boolean; modes: string[]; requiredCapabilities?: string[];
  variants?: { id: string; kind: string; status: string }[];
}
export interface DiagnosticCatalogConfig { version: 1; templates: DiagnosticTemplateConfig[]; diagnosisRules: DiagnosisRule[]; maintenanceDefinitions: MaintenanceDefinition[] }
export interface DiagnosticEvidenceConfig { version: 1; sources: { id: string; sourceId?: string; path: string; status: string }[] }
export interface MeasurementPointsConfig { version: 1; points: (MeasurementPointDefinition & { deviceId?: string; checkId?: string; field?: string; sourceIds?: string[] })[] }
export interface DiagnosticConfig { catalog: DiagnosticCatalogConfig; evidence: DiagnosticEvidenceConfig; measurement: MeasurementPointsConfig }
const object = (value: unknown): value is Record<string, any> => !!value && typeof value === 'object' && !Array.isArray(value);
const supported = new Set(['device-state', 'source-reachability', 'service-state', 'case-materials', 'thermal', 'three-phase', 'voltage-history']);
/** Pure validation shared by Node/browser. Registered metadata does not imply runtime model support. */
export function validateDiagnosticConfig(config: unknown, topology: TopologyConfig, scenarios: Scenario[] = [], fivePrevention?: FivePreventionConfig): string[] {
  const errors: string[] = [];
  const safetyTools = Array.isArray(fivePrevention?.voltageTools) ? fivePrevention.voltageTools : [];
  const safetyRegions = Array.isArray(fivePrevention?.regions) ? fivePrevention.regions : [];
  const safetyDevices = Array.isArray(fivePrevention?.devices) ? fivePrevention.devices : [];
  if (!object(config)) return ['diagnostics: 缺少诊断配置'];
  const arrays: Record<string, string> = { catalog: 'templates', evidence: 'sources', measurement: 'points' };
  for (const [key, array] of Object.entries(arrays)) if (!object(config[key]) || config[key].version !== 1 || !Array.isArray(config[key][array])) errors.push(`diagnostics.${key}.${array}: version=1且数组必需`);
  if (errors.length) return errors;
  const index = (items: any[], at: string) => {
    const found = new Map<string, any>();
    items.forEach((item, n) => { if (!object(item) || typeof item.id !== 'string' || !item.id.trim()) errors.push(`${at}[${n}].id: 必须是非空ID`);
      else if (found.has(item.id)) errors.push(`${at}[${n}].id: 重复ID ${item.id}`); else found.set(item.id, item); });
    return found;
  };
  const templates = index(config.catalog.templates, 'diagnostic-catalog.json.templates');
  const sources = index(config.evidence.sources, 'diagnostic-evidence.json.sources');
  const points = index(config.measurement.points, 'measurement-points.json.points');
  const devices = new Set(topology.devices.map(device => device.id));
  const observationTargets = new Set([...devices, ...topology.nodes.map(node => node.id), 'GEN', 'UTILITY_A', 'UTILITY_B', ...Object.keys(topology.keys ?? {}), ...safetyDevices.map(device=>device.id), ...(fivePrevention?.isolationDevices ?? []).map(device=>device.id)]);
  const sourceRefs = (refs: unknown, at: string) => { if (!Array.isArray(refs) || !refs.length) errors.push(`${at}: 必须引用来源`); else refs.forEach((id, n) => { if (!sources.has(id)) errors.push(`${at}[${n}]: 未知来源 ${id}`); }); };
  for (const [id, source] of sources) if (typeof source.path !== 'string' || !source.path.trim() || typeof source.status !== 'string') errors.push(`diagnostic-evidence.json.sources[${id}]: 缺少资料位置/状态`);
  for (const [id, point] of points) {
    const at = `measurement-points.json.points[${id}]`;
    if(point.label!==undefined && (typeof point.label!=='string'||!point.label.trim()))errors.push(`${at}.label: 测点名称必须为非空文字`);
    if(point.evidenceKind!==undefined && !['CURRENT','HISTORICAL'].includes(point.evidenceKind))errors.push(`${at}.evidenceKind: 必须明确当前或历史证据`);
    if (!observationTargets.has(point.targetId)) errors.push(`${at}.targetId: 未知设备 ${point.targetId}`);
    if (point.deviceId !== undefined && point.deviceId !== point.targetId) errors.push(`${at}.deviceId: 与targetId不一致`);
    if (!Array.isArray(point.checkItems) || !point.checkItems.length || point.checkItems.some((check: unknown) => typeof check !== 'string' || !check)) errors.push(`${at}.checkItems: 检查项必需`);
    if (!['SUPPORTED','UNSUPPORTED','NOT_APPLICABLE'].includes(point.capability)) errors.push(`${at}.capability: 未知支持状态`);
    if (!Array.isArray(point.dependencyKeys) || point.dependencyKeys.some((key: unknown) => typeof key !== 'string' || !key)) errors.push(`${at}.dependencyKeys: 依赖键非法`);
    if (point.sourceIds !== undefined) sourceRefs(point.sourceIds, `${at}.sourceIds`);
    if (point.toolIds !== undefined && (!Array.isArray(point.toolIds) || point.toolIds.some((id: unknown) => typeof id !== 'string' || !id.trim()))) errors.push(`${at}.toolIds: 工具ID非法`);
    sourceRefs([point.sourceId], `${at}.sourceId`);
    if (point.unit !== null && typeof point.unit !== 'string') errors.push(`${at}.unit: 必须为单位或null`);
    if (point.validityMs !== undefined && (typeof point.validityMs !== 'number' || !Number.isFinite(point.validityMs) || point.validityMs < 0)) errors.push(`${at}.validityMs: 非法延时`);
    if (point.quantity === 'categorical-state' && point.unit !== null) errors.push(`${at}.unit: 状态量不能配置物理单位`);
    if (point.capability === 'SUPPORTED' && (!['basic-state','voltage-tool-condition','voltage-test-status','pos','contact','spring_energy','trip_state','control-power','charge-motor','protection','service-status','teaching-model'].includes(point.field) || point.field!=='teaching-model' && point.unit !== null)) errors.push(`${at}.field: 本批只支持无量纲设备状态；相电压/温度模型未实现`);
    const safetyPoint = point.field === 'voltage-tool-condition' || point.field === 'voltage-test-status';
    if (safetyPoint) {
      if (typeof point.safetyToolId !== 'string' || !point.safetyToolId.trim() || typeof point.safetyRegionId !== 'string' || !point.safetyRegionId.trim()) errors.push(`${at}: 安全观测必须绑定工具和区域`);
      if (!Array.isArray(point.toolIds) || point.toolIds.length !== 1 || point.toolIds[0] !== point.safetyToolId) errors.push(`${at}.toolIds: 必须只包含所绑定工具`);
      if (fivePrevention) {
        const tool = safetyTools.find(item => object(item) && item.id === point.safetyToolId), region = safetyRegions.find(item => object(item) && item.id === point.safetyRegionId);
        const device = safetyDevices.find(item => object(item) && (item.mainSwitchId === point.targetId || item.id === point.targetId));
        if (!tool || !region || !device || !Array.isArray(device.regionIds) || !device.regionIds.includes(point.safetyRegionId) || !Array.isArray(tool.voltageDomainIds) || !tool.voltageDomainIds.includes(region.voltageDomainId)) errors.push(`${at}: 工具、区域、电压域或目标设备引用不匹配`);
      }
    } else if (point.safetyToolId !== undefined || point.safetyRegionId !== undefined) errors.push(`${at}: 普通测点不能携带安全工具绑定`);

  }
  const strings = (value: unknown, at: string, nonempty = true) => {
    if (!Array.isArray(value) || (nonempty && !value.length) || value.some(item => typeof item !== 'string' || !item.trim()) || new Set(value).size !== value.length) errors.push(`${at}: 必须为无重复非空字符串数组`);
  };
  for (const key of ['diagnosisRules', 'maintenanceDefinitions']) if (!Array.isArray(config.catalog[key])) errors.push(`diagnostic-catalog.json.${key}: 数组必需`);
  const rules = index(Array.isArray(config.catalog.diagnosisRules) ? config.catalog.diagnosisRules : [], 'diagnostic-catalog.json.diagnosisRules');
  // Action IDs may be reused across different targets, but not within a target.
  const maintenance = Array.isArray(config.catalog.maintenanceDefinitions) ? config.catalog.maintenanceDefinitions : [];
  const actionKeys = new Set<string>();
  const pointRef = (pointId: unknown, targetId: string, at: string) => { const point = points.get(pointId as string); if (!point || point.targetId !== targetId || point.capability !== 'SUPPORTED') errors.push(`${at}: 必须引用同设备已支持测点`); };
  for (const [id, rule] of rules) {
    const at = `diagnostic-catalog.json.diagnosisRules[${id}]`;
    if (!observationTargets.has(rule.targetId)) errors.push(`${at}.targetId: 未知设备`);
    if (typeof rule.causeCategory !== 'string' || !rule.causeCategory.trim()) errors.push(`${at}.causeCategory: 原因必需`);
    if (!['DEVICE_FAULT','NORMAL_INTERLOCK','TRANSIENT_CLEARED','INSUFFICIENT_EVIDENCE','HANDOFF'].includes(rule.conclusion)) errors.push(`${at}.conclusion: 未知结论`);
    sourceRefs(rule.sourceIds, `${at}.sourceIds`);
    const predicates = (items: unknown, path: string) => {
      if (!Array.isArray(items) || !items.length) { errors.push(`${path}: 非空证据条件必需`); return; }
      for (const item of items) {
        if (!object(item)) { errors.push(`${path}: 条件非法`); continue; }
        pointRef(item.pointId, rule.targetId, `${path}.pointId`);
        const field = points.get(item.pointId)?.field;
        const values: Record<string, unknown[]> = { 'voltage-tool-condition':['SERVICEABLE','FAULTED'], 'voltage-test-status':['DEAD_VERIFIED','LIVE'], 'control-power': ['AVAILABLE','UNAVAILABLE'], 'charge-motor': ['UNAVAILABLE'], 'service-status':['SUPPLIED','PENDING_RECOVERY','AVAILABLE','INTERRUPTED'], protection: ['NORMAL','PERSISTENT_CONDITION'], spring_energy: ['CHARGED','DISCHARGED'], trip_state: ['TRIPPED','NOT_TRIPPED'], contact: ['OPEN','CLOSED'], pos: ['DISCONNECTED','TEST','CONNECTED'] };
        if (field && field!=='teaching-model' && field!=='basic-state' && !values[field]?.includes(item.value)) errors.push(`${path}.value: 测点状态值不受支持`);
        if (!(typeof item.value === 'string' && item.value.trim()) && typeof item.value !== 'boolean' && !(typeof item.value === 'number' && Number.isFinite(item.value))) errors.push(`${path}.value: 明确有效值必需，不能使用null/异常值证明根因`);
      }
    };
    if (!Array.isArray(rule.alternatives) || !rule.alternatives.length) errors.push(`${at}.alternatives: 证据组必需`);
    else rule.alternatives.forEach((items: unknown, n: number) => predicates(items, `${at}.alternatives[${n}]`));
    if (rule.contradictions !== undefined) predicates(rule.contradictions, `${at}.contradictions`);
  }
  maintenance.forEach((definition: any, n: number) => {
    const at = `diagnostic-catalog.json.maintenanceDefinitions[${n}]`;
    if (!object(definition)) { errors.push(`${at}: 定义非法`); return; }
    const key = `${definition.targetId}:${definition.id}`;
    if (typeof definition.id !== 'string' || !definition.id.trim() || actionKeys.has(key)) errors.push(`${at}.id: 非空且设备内唯一ID必需`);
    actionKeys.add(key);
    if (!devices.has(definition.targetId)) errors.push(`${at}.targetId: 未知设备`);
    sourceRefs(definition.sourceIds, `${at}.sourceIds`);
    for (const field of ['roles','requiredConditions','requiredPointIds']) strings(definition[field], `${at}.${field}`);
    strings(definition.faultKinds, `${at}.faultKinds`, false);
    if (Array.isArray(definition.requiredPointIds)) definition.requiredPointIds.forEach((id: string) => pointRef(id, definition.targetId, `${at}.requiredPointIds`));
    const repair = definition.kind === 'REPAIR' && ['controlPower','chargeMotor'].includes(definition.componentId);
    const indicator=definition.kind==='REPAIR_INDICATOR'&&definition.componentId==='positionIndicator';
    const stop = definition.kind === 'STOP_AND_HANDOFF' && typeof definition.componentId === 'string' && definition.componentId.trim().length > 0;
    const handoff = definition.kind === 'HANDOFF' && typeof definition.componentId === 'string' && definition.componentId.trim().length > 0;
    if (!repair && !handoff && !stop && !indicator) errors.push(`${at}.kind/componentId: 仅允许已支持部件维修及显式配置的安全交接`);
    if (repair && (!Array.isArray(definition.faultKinds) || definition.faultKinds.length !== 1 || definition.faultKinds[0] !== definition.componentId || !['permit','isolated','access'].every(key => (Array.isArray(definition.requiredConditions) && definition.requiredConditions.includes(key))))) errors.push(`${at}: 维修故障范围或安全条件非法`);
    if(indicator && (definition.faultKinds?.length!==0 || !['safeStop','permit'].every(key=>Array.isArray(definition.requiredConditions)&&definition.requiredConditions.includes(key))))errors.push(`${at}: 外部指示维修必须安全停止与许可，不得清普通根因`);
    if(stop && (definition.faultKinds?.length!==0 || !['safeStop','permit'].every(key=>Array.isArray(definition.requiredConditions)&&definition.requiredConditions.includes(key)))) errors.push(`${at}: 停止交接不得清故障且必须安全停止与许可`);
    if (handoff && (definition.faultKinds?.length !== 0 || !['isolated','permit'].every(key => (Array.isArray(definition.requiredConditions) && definition.requiredConditions.includes(key))))) errors.push(`${at}: 交接不得清除故障且必须隔离记录`);
    if (!Array.isArray(definition.roles) || definition.roles.some((role: string) => !['LEARNER','INSTRUCTOR'].includes(role))) errors.push(`${at}.roles: 未授权角色`);
  });
  for (const [id, template] of templates) {
    const at = `diagnostic-catalog.json.templates[${id}]`;
    sourceRefs(template.sourceIds, `${at}.sourceIds`);
    if (!Array.isArray(template.capabilities) || !Array.isArray(template.modes) || template.modes.some((mode: string) => !['demo','practice','exam'].includes(mode))) errors.push(`${at}.capabilities/modes: 配置非法`);
    if (template.scenarioId !== null) {
      if (typeof template.scenarioId !== 'string' || !template.scenarioId) errors.push(`${at}.scenarioId: 场景ID非法`);
      for (const capability of template.requiredCapabilities ?? template.capabilities ?? []) if (!supported.has(capability)) errors.push(`${at}.requiredCapabilities: 未实现模型 ${capability}`);
    }
    if (template.assessmentReady !== true && Array.isArray(template.modes) && template.modes.includes('exam')) errors.push(`${at}.modes: 未验课程不能开放考试`);
    if (template.variants !== undefined) { if (Array.isArray(template.variants)) index(template.variants, `${at}.variants`); else errors.push(`${at}.variants: 数组必需`); }
  }
  for (const scenario of scenarios) {
    if (scenario.diagnostics?.enabled !== true) continue;
    const at = `scenario[${scenario.id}].diagnostics`;
    const options=scenario.diagnostics;
    if(options.serviceBindings!==undefined && (!Array.isArray(options.serviceBindings)||options.serviceBindings.some(b=>!b||!devices.has(b.targetId)||typeof b.serviceId!=='string'||!b.serviceId.trim()))) errors.push(`${at}.serviceBindings: 目标或服务引用无效`);
    if (options.virtualDeviceOverrides !== undefined) {
      if(options.virtualTeaching!==true || !Array.isArray(options.virtualDeviceOverrides)) errors.push(`${at}.virtualDeviceOverrides: 必须明确虚拟教学并使用数组`);
      else {const seen=new Set<string>();for (const item of options.virtualDeviceOverrides) {if(virtualDiagnosticOverrideError(item) || !devices.has(item?.deviceId) || seen.has(item?.deviceId))errors.push(`${at}.virtualDeviceOverrides: 设备/附件/电动再储能声明非法或重复`);if(item)seen.add(item.deviceId);}}
    }
    if(options.initialFaults!==undefined) {
      if(!Array.isArray(options.initialFaults)) errors.push(`${at}.initialFaults: 数组必需`);
      else {const ids=new Set<string>(); for(const f of options.initialFaults) {if(!f || !devices.has(f.deviceId) || !['controlPower','chargeMotor','protection'].includes(f.kind) || ids.has(`${f.deviceId}:${f.kind}`)) errors.push(`${at}.initialFaults: 未知或重复故障`); if(f) ids.add(`${f.deviceId}:${f.kind}`);}}
    }
    if(options.requiredVerifications!==undefined) {
      if(!Array.isArray(options.requiredVerifications) || !options.requiredVerifications.length) errors.push(`${at}.requiredVerifications: 非空数组必需`);
      else for(const r of options.requiredVerifications) if(!r || !devices.has(r.targetId) || !['DEVICE_READY','SERVICE_RESTORED','SAFE_HANDOFF','SAFE_STOP','NORMAL_OBSERVED'].includes(r.endpoint)) errors.push(`${at}.requiredVerifications: 目标或终点无效`);
    }
    for (const step of scenario.course?.steps ?? []) for (const instruction of step.instructions) {
      const input = instruction.input;
      if (input?.kind !== 'DIAGNOSTIC' || input.operation !== 'OBSERVE') continue;
      const point = points.get(input.request.pointId);
      if (point?.field !== 'voltage-tool-condition' && point?.field !== 'voltage-test-status') continue;
      const scope = scenario.fivePrevention;
      const device = safetyDevices.find(item => object(item) && (item.mainSwitchId === point.targetId || item.id === point.targetId));
      if (!fivePrevention || !scope?.enabled || !device || !Array.isArray(scope.deviceIds) || !scope.deviceIds.includes(device.id) || !Array.isArray(scope.regionIds) || !scope.regionIds.includes(point.safetyRegionId) || input.request.toolId !== point.safetyToolId) errors.push(`${at}.course[${step.id}]: 安全观测工具或区域不在当前课程范围`);
    }
    const template = templates.get(scenario.diagnostics.templateId);
    if (!template) errors.push(`${at}.templateId: 未知模板 ${scenario.diagnostics.templateId}`);
    else {
      if (template.scenarioId !== scenario.id) errors.push(`${at}.templateId: 模板场景不匹配`);
      if (template.assessmentReady !== true && scenario.modeOptions.exam) errors.push(`${at}: 未验课程不能开放考试`);
      for (const mode of ['demo','practice','exam'] as const) if (scenario.modeOptions[mode] && !template.modes?.includes(mode)) errors.push(`${at}.modes.${mode}: 模板未开放此模式`);
    }
  }
  const finite = (value: unknown, at: string) => { if (typeof value === 'number' && !Number.isFinite(value)) errors.push(`${at}: 非有限值`); else if (Array.isArray(value)) value.forEach((child, n) => finite(child, `${at}[${n}]`)); else if (object(value)) Object.entries(value).forEach(([key, child]) => finite(child, `${at}.${key}`)); };
  finite(config, 'diagnostics');
  return errors;
}
