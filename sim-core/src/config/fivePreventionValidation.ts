import { SAFETY_ACTION_TYPES } from '../types/safetyActions';
import type { Scenario, TopologyConfig } from '../types';

type Obj = Record<string, any>;
const object = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const array = (v: unknown): any[] => Array.isArray(v) ? v : [];
const text = (v: unknown): v is string => typeof v === 'string' && !!v.trim();
const phases = ['L1', 'L2', 'L3', 'N'];
const capabilities = ['rackable','mainCanBreakLoad','isolationCanBreakLoad','earthingSwitch','portableEarth','compartmentAccess','keyExchange','closeAtTest','secondaryRequiredAtTest','shutter'];
const collections = ['voltageDomains','terminals','regions','profiles','devices','isolationDevices','earthingDevices','earthingPoints','voltageTestPoints','voltageTools','portableEarths','compartments','doors','keys','keyExchanges','rules','tickets','couplingEdges','virtualNodes','sourceConflictRules'] as const;
export interface FivePreventionValidationContext { scenarios?: Scenario[]; operationEvidence?: unknown }

/** Pure untrusted-JSON boundary. A missing optional package is handled by the bundle validator. */
export function validateFivePreventionConfig(raw: unknown, topology: TopologyConfig, context: FivePreventionValidationContext = {}): string[] {
  const errors: string[] = [], root = 'five-prevention.json';
  if (!object(raw)) return [`${root}: 必须是对象`];
  if (!text(raw.version)) errors.push(`${root}.version: 缺少版本`);
  for (const field of Object.keys(raw)) if (!['version','parallelPolicy', ...collections].includes(field)) errors.push(`${root}.${field}: 未知配置字段`);
  const maps = Object.fromEntries(collections.map(name => [name, new Map<string, Obj>()])) as Record<typeof collections[number], Map<string, Obj>>;
  const identities = new Set<string>();
  for (const name of collections) {
    const values = raw[name] ?? (['virtualNodes','sourceConflictRules'].includes(name) ? [] : undefined);
    if (!Array.isArray(values)) { errors.push(`${root}.${name}: 必须是数组`); continue; }
    for (const [i, value] of values.entries()) {
      const at = `${root}.${name}[${i}]`;
      if (!object(value)) { errors.push(`${at}: 必须是对象`); continue; }
      if (!text(value.id) || ['__proto__','prototype','constructor'].includes(value.id)) { errors.push(`${at}.id: 非法ID`); continue; }
      if (identities.has(value.id)) errors.push(`${at}.id: 重复ID ${value.id}`);
      identities.add(value.id); maps[name].set(value.id, value);
    }
  }
  const schemas: Record<string,string> = {
    voltageDomains:'id label kind nominalKv basis', terminals:'id regionId voltageDomainId phase nodeId',
    regions:'id label voltageDomainId terminalIds isolationDeviceIds dependencyDeviceIds basis',
    profiles:'id kind label virtual capabilities basis', devices:'id label profileId mainSwitchId mainSwitchKind relatedControlIds regionIds isolationDeviceIds earthingDeviceIds compartmentIds',
    isolationDevices:'id deviceId kind regionIds associatedMainSwitchId canBreakLoad requiredKeyIds basis',
    earthingDevices:'id deviceId regionIds earthingPointIds requiredIsolationDeviceIds requiresVoltageTest motionMs handleRequired basis',
    earthingPoints:'id regionId voltageDomainId phases basis', voltageTestPoints:'id regionId voltageDomainId terminalIds phases defaultObservation basis',
    voltageTools:'id label voltageDomainIds requiredPhases requiresPreCheck requiresPostCheck testDurationMs evidenceValidityMs basis',
    portableEarths:'id label voltageDomainIds phases earthingPointIds groundFirst conductorsFirstOnRemoval requiresVoltageTest basis',
    compartments:'id deviceId label accessibleRegionIds doorId requiresIsolationDeviceIds requiresEarthing requiresVoltageTest requiredKeyIds motionMs shutterRequired basis',
    doors:'id compartmentId basis', keys:'id initialLocation lockIds releaseDependencies basis', keyExchanges:'id keyIds requiredKeyIds releasedKeyIds basis',
    rules:'id prevention deviceIds regionIds requiresRuleIds conditions basis', tickets:'id version validForMs steps basis',
    sourceConflictRules:'id sources basis',couplingEdges:'id fromTerminalId toTerminalId kind direction control basis', virtualNodes:'id label voltageDomainId basis',
  };
  for(const name of collections) for(const [id,value] of maps[name]) for(const field of Object.keys(value)) if(!schemas[name].split(' ').includes(field)) errors.push(`${root}.${name}[${id}].${field}: 未知字段或非法安全默认值`);
  const at = (name: string, id: string) => `${root}.${name}[${id}]`;
  const documents = new Set(object(context.operationEvidence) && Array.isArray(context.operationEvidence.documents) ? context.operationEvidence.documents.filter(object).map((d: Obj) => d.id) : []);
  const evidenceRules = new Map<string, Obj>(object(context.operationEvidence) && object(context.operationEvidence.fivePrevention) && Array.isArray(context.operationEvidence.fivePrevention.rules) ? context.operationEvidence.fivePrevention.rules.filter(object).map((r: Obj) => [r.ruleId, r]) : []);
  const basis = (value: unknown, path: string) => {
    if (!object(value)) { errors.push(`${path}: 缺少SafetyBasis`); return; }
    if (!['document','photo','teaching','unknown'].includes(value.source) || !text(value.referenceId) || !text(value.statement) || typeof value.verified !== 'boolean') errors.push(`${path}: 来源/引用/说明/核验标识不完整`);
    if (value.source === 'unknown' && value.verified === true) errors.push(`${path}.verified: 未知来源不能声明已核验`);
    if (value.documentId !== undefined && (!text(value.documentId) || (context.operationEvidence !== undefined && !documents.has(value.documentId)))) errors.push(`${path}.documentId: 未知文档 ${value.documentId}`);
    if (value.evidenceRuleId !== undefined && (!text(value.evidenceRuleId) || (context.operationEvidence !== undefined && !evidenceRules.has(value.evidenceRuleId)))) errors.push(`${path}.evidenceRuleId: 未知五防资料规则 ${value.evidenceRuleId}`);
    if (value.source === 'document' && !text(value.documentId)) errors.push(`${path}.documentId: 文献来源必须关联索引`);
  };
  const refs = (value: Obj, field: string, target: Map<string, Obj>, path: string, optional = false, nonempty = false): string[] => {
    const list = value[field];
    if (list === undefined && optional) return [];
    if (!Array.isArray(list)) { errors.push(`${path}.${field}: 必须是引用数组`); return []; }
    if (nonempty && !list.length) errors.push(`${path}.${field}: 不得为空`);
    const seen = new Set<string>();
    for (const id of list) {
      if (!text(id) || !target.has(id)) errors.push(`${path}.${field}: 未知引用 ${String(id)}`);
      if (seen.has(id)) errors.push(`${path}.${field}: 重复引用 ${String(id)}`);
      seen.add(id);
    }
    return list.filter(text);
  };
  const ref = (value: Obj, field: string, target: Map<string, Obj>, path: string): Obj | undefined => {
    if (!text(value[field]) || !target.has(value[field])) errors.push(`${path}.${field}: 未知引用 ${String(value[field])}`);
    return target.get(value[field]);
  };
  const bool = (value: Obj, fields: string[], path: string) => { for (const field of fields) if (typeof value[field] !== 'boolean') errors.push(`${path}.${field}: 必须是明确布尔值`); };
  const number = (value: Obj, fields: string[], path: string, positive = false) => { for (const field of fields) if (typeof value[field] !== 'number' || !Number.isFinite(value[field]) || (positive ? value[field] <= 0 : value[field] < 0)) errors.push(`${path}.${field}: 必须是有限${positive ? '正' : '非负'}数`); };
  const phaseList = (value: Obj, field: string, path: string): string[] => {
    const list = value[field];
    if (!Array.isArray(list) || !list.length || new Set(list).size !== list.length || list.some(p => !phases.includes(p))) { errors.push(`${path}.${field}: 必须是唯一且非空的相别数组`); return []; }
    return list;
  };
  const { voltageDomains, terminals, regions, profiles, devices, isolationDevices, earthingDevices, earthingPoints, voltageTestPoints, voltageTools, portableEarths, compartments, doors, keys, keyExchanges, rules, tickets, couplingEdges, virtualNodes } = maps;
  const topologyDevices = new Map(array(topology.devices).filter(object).map(d => [d.id, d]));
  const topologyNodes = new Map(array(topology.nodes).filter(object).map(n => [n.id, n]));
  const electrical = new Map<string, Obj>(topologyDevices);
  const allTargets = new Map<string, Obj>([...electrical, ...devices, ...isolationDevices, ...earthingDevices, ...compartments, ...doors, ...keys, ...portableEarths, ...voltageTools]);
  const locks = new Map<string, Obj>([...isolationDevices, ...earthingDevices, ...compartments, ...doors, ...keyExchanges]);
  for (const name of collections) if (!['terminals','devices'].includes(name)) for (const [id, value] of maps[name]) basis(value.basis, `${at(name,id)}.basis`);
  for (const [id, value] of voltageDomains) {
    const path = at('voltageDomains',id);
    if (!text(value.label) || !['LV','HV','VIRTUAL'].includes(value.kind)) errors.push(`${path}: 缺少名称或电压域类别`);
    if (value.nominalKv !== undefined) number(value, ['nominalKv'], path, true);
  }
  for (const [id, value] of virtualNodes) {
    ref(value, 'voltageDomainId', voltageDomains, at('virtualNodes',id));
    if (topologyNodes.has(id)) errors.push(`${at('virtualNodes',id)}.id: 与真实电气节点重复`);
  }
  for (const [id, value] of terminals) {
    const path = at('terminals',id), region = ref(value, 'regionId', regions, path);
    ref(value, 'voltageDomainId', voltageDomains, path);
    if (!phases.includes(value.phase)) errors.push(`${path}.phase: 未知相别`);
    if (region && (region.voltageDomainId !== value.voltageDomainId || !Array.isArray(region.terminalIds) || !region.terminalIds.includes(id))) errors.push(`${path}.regionId: 区域端子归属或电压域不一致`);
    if (value.nodeId !== undefined && (!text(value.nodeId) || (!topologyNodes.has(value.nodeId) && !virtualNodes.has(value.nodeId)))) errors.push(`${path}.nodeId: 未知电气/虚拟节点 ${value.nodeId}`);
    if (virtualNodes.has(value.nodeId) && virtualNodes.get(value.nodeId)!.voltageDomainId !== value.voltageDomainId) errors.push(`${path}.nodeId: 跨电压域虚拟节点`);
  }
  for (const [id, value] of regions) {
    const path = at('regions',id);
    ref(value, 'voltageDomainId', voltageDomains, path);
    const own = refs(value, 'terminalIds', terminals, path, false, true);
    for (const terminalId of own) if (terminals.get(terminalId)?.regionId !== id) errors.push(`${path}.terminalIds: 端子 ${terminalId} 不属于此区域`);
    const isolations=refs(value, 'isolationDeviceIds', isolationDevices, path);
    for(const isolation of isolations) if(isolationDevices.has(isolation)&&!array(isolationDevices.get(isolation)!.regionIds).includes(id)) errors.push(`${path}.isolationDeviceIds: 隔离边界不包含此区域`);
    refs(value, 'dependencyDeviceIds', new Map([...electrical, ...devices, ...isolationDevices]), path, true);
  }
  for (const [id, value] of profiles) {
    const path = at('profiles',id), cap = value.capabilities;
    if (!['VIRTUAL_TRUCK','VIRTUAL_FIXED','VIRTUAL_RING'].includes(value.kind) || value.virtual !== true || !text(value.label)) errors.push(`${path}: 必须是明确标识的三类虚拟教学profile`);
    if (!object(cap)) { errors.push(`${path}.capabilities: 缺少能力对象`); continue; }
    bool(cap, capabilities.filter(key => key !== 'shutter'), `${path}.capabilities`);
    for (const field of Object.keys(cap)) if (!capabilities.includes(field)) errors.push(`${path}.capabilities.${field}: 未知能力`);
    if (cap.shutter !== undefined) bool(cap, ['shutter'], `${path}.capabilities`);
    if (value.kind !== 'VIRTUAL_TRUCK' && (cap.rackable || cap.closeAtTest || cap.secondaryRequiredAtTest)) errors.push(`${path}.capabilities: 固定/环网柜不能继承抽架或试验位能力`);
    if (value.kind === 'VIRTUAL_TRUCK' && cap.rackable !== true) errors.push(`${path}.capabilities.rackable: 手车配置必须明确抽架能力`);
    if (!object(value.basis) || value.basis.source !== 'teaching' || value.basis.verified !== false) errors.push(`${path}.basis: 虚拟能力必须标教学设定而非实机已确认`);
  }
  const controlOwners=new Map<string,string>();
  for (const [id, value] of devices) {
    const path = at('devices',id), profile = ref(value, 'profileId', profiles, path), main = topologyDevices.get(value.mainSwitchId);
    if (!main) errors.push(`${path}.mainSwitchId: 未知电气设备 ${value.mainSwitchId}`);
    if (!['breaker','switch_fixed_rotary'].includes(value.mainSwitchKind) || (main && ((value.mainSwitchKind === 'breaker' && !['ACB_DRAWOUT','ACB_DRAWOUT_WITH_LOTO'].includes(main.type)) || (value.mainSwitchKind === 'switch_fixed_rotary' && main.type !== 'SWITCH_FIXED_ROTARY')))) errors.push(`${path}.mainSwitchKind: 与主开关类型不匹配`);
    const related=refs(value,'relatedControlIds',electrical,path,true);
    for(const control of [value.mainSwitchId,...related]) {
      if(controlOwners.has(control)) errors.push(`${path}.relatedControlIds: 控制器 ${control} 已归属 ${controlOwners.get(control)}，授权目标不唯一`);
      else controlOwners.set(control,id);
    }
    refs(value, 'regionIds', regions, path, false, true);
    for (const field of ['isolationDeviceIds','earthingDeviceIds','compartmentIds']) {
      const target=maps[field === 'compartmentIds' ? 'compartments' : field === 'isolationDeviceIds' ? 'isolationDevices' : 'earthingDevices'];
      const ids=refs(value, field, target, path);
      for(const child of ids) if(target.has(child)&&target.get(child)!.deviceId!==id) errors.push(`${path}.${field}: 不能登记其他柜的机构 ${child}`);
    }
    if (profile && object(profile.capabilities)) {
      if (!profile.capabilities.earthingSwitch && value.earthingDeviceIds?.length) errors.push(`${path}.earthingDeviceIds: profile无地刀能力`);
      if (!profile.capabilities.compartmentAccess && value.compartmentIds?.length) errors.push(`${path}.compartmentIds: profile无隔室访问能力`);
    }
  }
  const membership = (value: Obj, name: 'isolationDevices'|'earthingDevices'|'compartments', field: string, id: string): Obj | undefined => {
    const device = ref(value, 'deviceId', devices, at(name,id));
    if (device && (!Array.isArray(device[field]) || !device[field].includes(id))) errors.push(`${at(name,id)}.deviceId: 实例未登记此设备`);
    return device;
  };
  for (const [id, value] of isolationDevices) {
    const path = at('isolationDevices',id), device = membership(value,'isolationDevices','isolationDeviceIds',id), profile = profiles.get(device?.profileId);
    refs(value,'regionIds',regions,path,false,true); refs(value,'requiredKeyIds',keys,path,true);
    bool(value,['canBreakLoad'],path);
    if (!['DISCONNECTOR','LOAD_BREAK_SWITCH','TRUCK_CONTACT'].includes(value.kind)) errors.push(`${path}.kind: 未知隔离设备类别`);
    if (!device || value.associatedMainSwitchId !== device.mainSwitchId) errors.push(`${path}.associatedMainSwitchId: 必须关联本实例主开关`);
    if (profile && ((value.kind === 'TRUCK_CONTACT' && !profile.capabilities?.rackable) || value.canBreakLoad !== profile.capabilities?.isolationCanBreakLoad || (value.kind === 'DISCONNECTOR' && value.canBreakLoad))) errors.push(`${path}: 隔离开断/抽架能力与profile矛盾`);
    for (const region of array(value.regionIds)) if (device && !array(device.regionIds).includes(region)) errors.push(`${path}.regionIds: 引用本实例以外区域 ${region}`);
    if (value.requiredKeyIds?.length && !profile?.capabilities?.keyExchange) errors.push(`${path}.requiredKeyIds: profile无钥匙交换能力`);
  }
  for (const [id, value] of earthingPoints) {
    const path=at('earthingPoints',id), region=ref(value,'regionId',regions,path);
    ref(value,'voltageDomainId',voltageDomains,path); phaseList(value,'phases',path);
    if (region && value.voltageDomainId !== region.voltageDomainId) errors.push(`${path}.voltageDomainId: 接地点跨电压域`);
  }
  const requiredVoltageRegions = new Set<string>();
  for (const [id,value] of earthingDevices) {
    const path=at('earthingDevices',id), device=membership(value,'earthingDevices','earthingDeviceIds',id);
    const own=refs(value,'regionIds',regions,path,false,true); refs(value,'earthingPointIds',earthingPoints,path,false,true); refs(value,'requiredIsolationDeviceIds',isolationDevices,path,false,true);
    bool(value,['requiresVoltageTest'],path); number(value,['motionMs'],path);
    if(value.handleRequired!==undefined) bool(value,['handleRequired'],path);
    if (device && !profiles.get(device.profileId)?.capabilities?.earthingSwitch) errors.push(`${path}.deviceId: 无地刀能力设备不能装配地刀`);
    for(const pointId of array(value.earthingPointIds)) if (earthingPoints.has(pointId) && !own.includes(earthingPoints.get(pointId)!.regionId)) errors.push(`${path}.earthingPointIds: 接地点不属于接地区域`);
    if(value.requiresVoltageTest) own.forEach(id=>requiredVoltageRegions.add(id));
  }
  for(const [id,value] of compartments) {
    const path=at('compartments',id),device=membership(value,'compartments','compartmentIds',id),door=ref(value,'doorId',doors,path);
    const own=refs(value,'accessibleRegionIds',regions,path,false,true); refs(value,'requiresIsolationDeviceIds',isolationDevices,path,false,true); refs(value,'requiredKeyIds',keys,path,true);
    bool(value,['requiresEarthing','requiresVoltageTest'],path); number(value,['motionMs'],path);
    if(door && door.compartmentId!==id) errors.push(`${path}.doorId: 门所属隔室不一致`);
    if(value.shutterRequired!==undefined) bool(value,['shutterRequired'],path);
    if(value.shutterRequired && !profiles.get(device?.profileId)?.capabilities?.shutter) errors.push(`${path}.shutterRequired: profile无活门能力`);
    for(const region of own) if(device && !array(device.regionIds).includes(region)) errors.push(`${path}.accessibleRegionIds: 引用其他柜区域`);
    if(value.requiresVoltageTest) own.forEach(id=>requiredVoltageRegions.add(id));
    if(value.requiresEarthing) for(const region of own) if(![...earthingDevices.values()].some(e=>array(e.regionIds).includes(region)) && ![...portableEarths.values()].some(k=>array(k.earthingPointIds).some((point:string)=>earthingPoints.get(point)?.regionId===region))) errors.push(`${path}.requiresEarthing: 区域 ${region} 无可用接地设备/套件`);
  }
  for(const [id,value] of doors) { const comp=ref(value,'compartmentId',compartments,at('doors',id)); if(comp && comp.doorId!==id) errors.push(`${at('doors',id)}.compartmentId: 隔室门双向引用不一致`); }
  for(const [id,value] of voltageTestPoints) {
    const path=at('voltageTestPoints',id),region=ref(value,'regionId',regions,path);
    ref(value,'voltageDomainId',voltageDomains,path); const ids=refs(value,'terminalIds',terminals,path,false,true), own=phaseList(value,'phases',path);
    if(value.defaultObservation!=='UNKNOWN') errors.push(`${path}.defaultObservation: 安全缺省必须UNKNOWN，不得用缺测推定DEAD`);
    if(region && region.voltageDomainId!==value.voltageDomainId) errors.push(`${path}.voltageDomainId: 验电点跨电压域`);
    for(const tid of ids) { const t=terminals.get(tid); if(t && (t.regionId!==value.regionId || t.voltageDomainId!==value.voltageDomainId || !own.includes(t.phase))) errors.push(`${path}.terminalIds: 端子区域/电压域/相别不匹配`); }
    for(const phase of own) if(!ids.some(t=>terminals.get(t)?.phase===phase)) errors.push(`${path}.phases: 相别 ${phase} 无对应端子`);
  }
  for(const [id,value] of voltageTools) {
    const path=at('voltageTools',id); refs(value,'voltageDomainIds',voltageDomains,path,false,true); phaseList(value,'requiredPhases',path); bool(value,['requiresPreCheck','requiresPostCheck'],path); number(value,['testDurationMs'],path); number(value,['evidenceValidityMs'],path,true);
    if(!value.requiresPreCheck || !value.requiresPostCheck) errors.push(`${path}: 验电工具不得跳过前后自检`);
  }
  for(const regionId of requiredVoltageRegions) {
    const region=regions.get(regionId); if(!region) continue;
    const needed=new Set(array(region.terminalIds).map((id:string)=>terminals.get(id)?.phase));
    const points=[...voltageTestPoints.values()].filter(p=>p.regionId===regionId && p.voltageDomainId===region.voltageDomainId);
    for(const phase of needed) if(!points.some(p=>Array.isArray(p.phases)&&p.phases.includes(phase))) errors.push(`${at('regions',regionId)}: 验电点未覆盖规定相别 ${String(phase)}`);
    if(![...voltageTools.values()].some(tool=>array(tool.voltageDomainIds).includes(region.voltageDomainId) && [...needed].every(phase=>array(tool.requiredPhases).includes(phase)))) errors.push(`${at('regions',regionId)}: 无覆盖电压域及相别的验电工具`);
  }
  for(const [id,value] of portableEarths) {
    const path=at('portableEarths',id); const domains=refs(value,'voltageDomainIds',voltageDomains,path,false,true), own=phaseList(value,'phases',path), points=refs(value,'earthingPointIds',earthingPoints,path,false,true);
    bool(value,['groundFirst','conductorsFirstOnRemoval','requiresVoltageTest'],path);
    if(value.groundFirst!==true || value.conductorsFirstOnRemoval!==true) errors.push(`${path}: 地线必须先接地端、撤除时先拆导体端`);
    for(const point of points) { const p=earthingPoints.get(point); if(p && (!domains.includes(p.voltageDomainId) || !own.every(phase=>array(p.phases).includes(phase)))) errors.push(`${path}.earthingPointIds: 套件与接地点电压域/相别不匹配`); }
  }
  const conditions=(value:unknown,path:string) => {
    if(!Array.isArray(value)) { errors.push(`${path}: 必须是条件数组`); return; }
    const assigned=new Map<string,unknown>();
    const fields=['position','auxiliaryPosition','jammed','door','locked','shutter','contact','pos','charged','trip_state','tag_LOTO','location','lost','groundEnd','condition'];
    for(const [i,c] of value.entries()) {
      if(!object(c)) { errors.push(`${path}[${i}]: 必须是条件对象`); continue; }
      if(!allTargets.has(c.targetId)) errors.push(`${path}[${i}].targetId: 未知目标 ${c.targetId}`);
      if(!fields.includes(c.field) || !['string','boolean'].includes(typeof c.equals)) errors.push(`${path}[${i}]: 未知状态字段或条件值`);
      const literalSets: Record<string, unknown[]> = {
        position: keys.has(c.targetId) ? ['LOCKED','RELEASED','UNKNOWN'] : ['OPEN','CLOSED','INTERMEDIATE','MOVING','UNKNOWN'],
        auxiliaryPosition: ['OPEN','CLOSED','INTERMEDIATE','MOVING','UNKNOWN'], door: ['OPEN','CLOSED','MOVING','UNKNOWN'],
        shutter: ['OPEN','CLOSED','UNKNOWN'], contact: ['OPEN','CLOSED'], pos: ['CONNECTED','TEST','DISCONNECTED'],
        trip_state: ['NOT_TRIPPED','TRIPPED'], tag_LOTO: ['ON','OFF'], groundEnd: ['CONNECTED','DISCONNECTED','UNKNOWN'],
        condition: ['SERVICEABLE','FAULTED','UNKNOWN'], locked: [true,false,'UNKNOWN'], jammed: [true,false], charged: [true,false], lost: [true,false],
      };
      if(literalSets[c.field] && !literalSets[c.field].includes(c.equals)) errors.push(`${path}[${i}].equals: 无法满足的状态值`);
      const targetFields = isolationDevices.has(c.targetId) ? ['position','auxiliaryPosition','jammed']
        : earthingDevices.has(c.targetId) ? ['position','auxiliaryPosition']
        : compartments.has(c.targetId) || doors.has(c.targetId) ? ['door','locked','shutter']
        : keys.has(c.targetId) ? ['position','location','lost']
        : portableEarths.has(c.targetId) ? ['groundEnd'] : voltageTools.has(c.targetId) ? ['condition']
        : ['contact','pos','charged','trip_state','tag_LOTO'];
      if(!targetFields.includes(c.field)) errors.push(`${path}[${i}].field: 目标不具备此状态字段`);
      const key=`${c.targetId}/${c.field}`;
      if(assigned.has(key) && assigned.get(key)!==c.equals) errors.push(`${path}[${i}]: 无法同时满足的矛盾条件 ${key}`);
      assigned.set(key,c.equals);
    }
  };
  for(const [id,value] of keys) {
    const path=at('keys',id); refs(value,'lockIds',locks,path,false,true); conditions(value.releaseDependencies,`${path}.releaseDependencies`);
    if(!['OPERATOR','STORAGE'].includes(value.initialLocation) && (!locks.has(value.initialLocation)||!array(value.lockIds).includes(value.initialLocation))) errors.push(`${path}.initialLocation: 未知锁位/交换盒 ${value.initialLocation}`);
  }
  for(const [id,value] of keyExchanges) {
    const path=at('keyExchanges',id), inventory=refs(value,'keyIds',keys,path,false,true), req=refs(value,'requiredKeyIds',keys,path,false,true), released=refs(value,'releasedKeyIds',keys,path,false,true);
    for(const key of [...req,...released]) {
      if(!inventory.includes(key)) errors.push(`${path}.keyIds: 所需/释放钥匙 ${key} 不在库存中`);
      if(keys.has(key)&&!array(keys.get(key)!.lockIds).includes(id)) errors.push(`${path}.keyIds: 钥匙 ${key} 未声明适用于此交换箱锁位`);
    }
    if(req.some(key=>released.includes(key))) errors.push(`${path}: 同一钥匙不能同时作为输入与释放产物`);
    for(const key of released) if(keys.get(key)?.initialLocation!==id) errors.push(`${path}.releasedKeyIds: 钥匙 ${key} 初始不在此交换盒`);
  }
  const reachable=new Set([...keys.values()].filter(k=>!keyExchanges.has(k.initialLocation)).map(k=>k.id));
  for(let n=0;n<keyExchanges.size;n++) for(const exchange of keyExchanges.values()) if(Array.isArray(exchange.requiredKeyIds)&&exchange.requiredKeyIds.every((id:string)=>reachable.has(id))) for(const id of array(exchange.releasedKeyIds)) reachable.add(id);
  for(const [id,value] of keys) if(keyExchanges.has(value.initialLocation)&&!reachable.has(id)) errors.push(`${at('keys',id)}.initialLocation: 钥匙交换库存无可达释放路径（循环依赖）`);
  const visiting=new Set<string>(),visited=new Set<string>();
  const visit=(id:string) => { if(visiting.has(id)) { errors.push(`${at('rules',id)}.requiresRuleIds: 闭锁依赖环`); return; } if(visited.has(id)) return; visiting.add(id); const rule=rules.get(id); for(const dep of Array.isArray(rule?.requiresRuleIds)?rule.requiresRuleIds:[]) if(rules.has(dep)) visit(dep); visiting.delete(id);visited.add(id); };
  for(const [id,value] of rules) {
    const path=at('rules',id); if(!['FP1','FP2','FP3','FP4','FP5'].includes(value.prevention)) errors.push(`${path}.prevention: 未知五防目标`);
    refs(value,'deviceIds',devices,path,false,true); refs(value,'regionIds',regions,path,false,true); refs(value,'requiresRuleIds',rules,path); conditions(value.conditions,`${path}.conditions`);
    if(value.basis?.evidenceRuleId && evidenceRules.has(value.basis.evidenceRuleId) && evidenceRules.get(value.basis.evidenceRuleId)!.target!==value.prevention) errors.push(`${path}.basis.evidenceRuleId: 资料规则五防目标不匹配`);
    visit(id);
  }
  const newCourseTickets = new Set((context.scenarios ?? []).filter(scenario => scenario.fivePrevention?.enabled && scenario.fivePrevention.permitMode !== 'FREE' && array(scenario.course?.steps).some(step => object(step) && array(step.instructions).some(instruction => object(instruction) && array(instruction.until).some(condition => object(condition) && condition.target === 'safety')))).map(scenario => scenario.fivePrevention?.enabled ? scenario.fivePrevention.ticketId : undefined));
  const objectOwners = (id:string): string[] => {
    const direct = [...devices.values()].filter(device => device.mainSwitchId===id || array(device.relatedControlIds).includes(id));
    if(direct.length) return direct.map(device=>device.id);
    const owned=isolationDevices.get(id)??earthingDevices.get(id)??compartments.get(id);
    if(owned) return [owned.deviceId];
    const door=doors.get(id); if(door) return [compartments.get(door.compartmentId)?.deviceId].filter(text);
    const region=regions.has(id)?id:voltageTestPoints.get(id)?.regionId??earthingPoints.get(id)?.regionId;
    return region ? [...devices.values()].filter(device=>array(device.regionIds).includes(region)).map(device=>device.id) : [];
  };
  const actions: readonly string[] = ['MAINTENANCE_ACTION','ATS_SET_SOURCE','ATS_CLOSE_OUTPUT','ATS_OPEN_OUTPUT','KEY_INSERT','KEY_REMOVE','BREAKER_OPEN','BREAKER_CLOSE','BREAKER_CHARGE','BREAKER_RACK_IN','BREAKER_RACK_OUT','BREAKER_RESET','OPEN','CLOSE','RACK_IN','RACK_OUT','RESET_TRIP','CHARGE','RESET_PROTECTION','SWITCH_OPEN','SWITCH_CLOSE',...SAFETY_ACTION_TYPES];
  const breakerAliases: Record<string,string> = { OPEN:'BREAKER_OPEN', CLOSE:'BREAKER_CLOSE', RACK_IN:'BREAKER_RACK_IN', RACK_OUT:'BREAKER_RACK_OUT', RESET_TRIP:'BREAKER_RESET', CHARGE:'BREAKER_CHARGE' };
  for(const [id,value] of tickets) {
    const path=at('tickets',id); if(!text(value.version)) errors.push(`${path}.version: 缺少版本`); number(value,['validForMs'],path,true);
    if(!Array.isArray(value.steps)||!value.steps.length) { errors.push(`${path}.steps: 缺少操作票步骤`);continue; }
    const stepIds=new Set<string>();
    for(const [i,step] of value.steps.entries()) {
      const sat=`${path}.steps[${i}]`; if(!object(step)) { errors.push(`${sat}: 必须是对象`); continue; }
      if(step.label!==undefined&&!text(step.label)) errors.push(`${sat}.label: 标签必须是非空文本`);
      if(!text(step.id)||stepIds.has(step.id)) errors.push(`${sat}.id: 空白或重复步骤`);stepIds.add(step.id);
      const device=ref(step,'deviceId',devices,sat); const own=refs(step,'regionIds',regions,sat,false,true);
      if(newCourseTickets.has(id)&&!text(step.targetObjectId)) errors.push(`${sat}.targetObjectId: 新五防课程必须精确绑定动作对象`);
      if(step.targetObjectId!==undefined) {
        if(!text(step.targetObjectId)||!objectOwners(step.targetObjectId).includes(step.deviceId)) errors.push(`${sat}.targetObjectId: 目标不存在或不属于授权设备`);
        for(const declaredAction of array(step.allowedActions).filter(text)) {
          const action=breakerAliases[declaredAction]??declaredAction;
          const target=step.targetObjectId;
          const valid=action.startsWith('ISOLATION_')?isolationDevices.has(target):action.startsWith('EARTHING_')?earthingDevices.has(target):action.startsWith('COMPARTMENT_')?compartments.has(target):action==='VOLTAGE_TEST'?voltageTestPoints.has(target):action.startsWith('VOLTAGE_TOOL_')?regions.has(target):action.startsWith('PORTABLE_EARTH_')?earthingPoints.has(target):action.startsWith('SAFETY_KEY_')?locks.has(target):action.startsWith('BREAKER_')||action==='RESET_PROTECTION'?['ACB_DRAWOUT','ACB_DRAWOUT_WITH_LOTO'].includes(topologyDevices.get(target)?.type??''):action.startsWith('SWITCH_')?topologyDevices.get(target)?.type==='SWITCH_FIXED_ROTARY':action.startsWith('ATS_')?topologyDevices.get(target)?.type==='ATS_ASCO_BYPASS':true;
          if(!valid) errors.push(`${sat}.targetObjectId: 目标类型不能执行 ${action}`);
        }
      }
      if(!Array.isArray(step.allowedActions)||!step.allowedActions.length||step.allowedActions.some(a=>!actions.includes(a))) errors.push(`${sat}.allowedActions: 未知或空动作`);
      if(!Array.isArray(step.allowedOperators)||!step.allowedOperators.length||step.allowedOperators.some(o=>!['TRAINEE','SCRIPT','SYSTEM'].includes(o))) errors.push(`${sat}.allowedOperators: 未知或空角色`);
      for(const region of own) if(device && !array(device.regionIds).includes(region)) errors.push(`${sat}.regionIds: 操作票跨设备区域`);
      const cap=profiles.get(device?.profileId)?.capabilities;
      for(const declaredAction of array(step.allowedActions).filter(text)) {
        const action=breakerAliases[declaredAction]??declaredAction;
        if(cap && ((action.startsWith('EARTHING_')&&!cap.earthingSwitch)||(action.startsWith('BREAKER_RACK_')&&!cap.rackable)||(action.startsWith('PORTABLE_EARTH_')&&!cap.portableEarth)||(action.startsWith('COMPARTMENT_')&&!cap.compartmentAccess))) errors.push(`${sat}.allowedActions: profile无 ${action} 能力`);
      }
    }
  }
  for(const [id,value] of couplingEdges) {
    const path=at('couplingEdges',id), from=ref(value,'fromTerminalId',terminals,path),to=ref(value,'toTerminalId',terminals,path);
    if(!['CABLE','BUS','TRANSFORMER','UNKNOWN'].includes(value.kind)||!['BIDIRECTIONAL','FORWARD'].includes(value.direction)) errors.push(`${path}: 耦合类别/方向非法`);
    if(from&&to&&(from.phase!==to.phase||(from.voltageDomainId!==to.voltageDomainId&&value.kind!=='TRANSFORMER'))) errors.push(`${path}: 非变压器跨电压域或跨相耦合`);
    if(value.control!==undefined) {
      const c=value.control;
      if(!object(c)||!['breaker','switch_fixed_rotary','ats','safety_isolation'].includes(c.kind)) errors.push(`${path}.control: 未知控制能力`);
      else if(c.kind==='safety_isolation') ref(c,'id',isolationDevices,`${path}.control`);
      else { const d=topologyDevices.get(c.id); if(!d || ({breaker:['ACB_DRAWOUT','ACB_DRAWOUT_WITH_LOTO'],switch_fixed_rotary:['SWITCH_FIXED_ROTARY'],ats:['ATS_ASCO_BYPASS']} as Record<string,string[]>)[c.kind]?.includes(d.type)!==true) errors.push(`${path}.control.id: 控制器类别与电气设备不匹配`); if(c.kind==='ats'&&!['NORMAL_CONTACT','EMERG_CONTACT','OUTPUT_ISOLATOR'].includes(c.channel)) errors.push(`${path}.control.channel: ATS必须明确通道`); }
    }
  }
  const sources=new Map<string,Obj>((topology.sources ?? []).map(source=>[source.id,source]));
  for(const [id,rule] of maps.sourceConflictRules) {
    const path=at('sourceConflictRules',id), ids=refs(rule,'sources',sources,path,false,true);
    if(ids.length<2) errors.push(`${path}.sources: 禁止并列规则至少包含两个不同电源`);
    if(rule.basis?.evidenceRuleId && evidenceRules.has(rule.basis.evidenceRuleId) && evidenceRules.get(rule.basis.evidenceRuleId)!.target!=='FP4') errors.push(`${path}.basis.evidenceRuleId: 并列策略必须引用FP4资料`);
  }
  if(raw.parallelPolicy!==undefined) {
    const policy=raw.parallelPolicy,path=`${root}.parallelPolicy`;
    if(!object(policy)||policy.default!=='DENY') errors.push(`${path}.default: 未声明组合必须拒绝，不能默认允许并列`);
    else {
      if(policy.basis!==undefined) basis(policy.basis,`${path}.basis`);
      for(const key of Object.keys(policy)) if(!['default','allowedSourceCombinations','basis'].includes(key)) errors.push(`${path}.${key}: 未知并列策略字段`);
      if(policy.allowedSourceCombinations!==undefined&&!Array.isArray(policy.allowedSourceCombinations)) errors.push(`${path}.allowedSourceCombinations: 必须是显式组合数组`);
      for(const [i,combination] of array(policy.allowedSourceCombinations).entries()) {
        if(!Array.isArray(combination)||combination.length<2||new Set(combination).size!==combination.length||combination.some(id=>!sources.has(id))) errors.push(`${path}.allowedSourceCombinations[${i}]: 未知或重复电源`);
        else if([...maps.sourceConflictRules.values()].some(rule=>array(rule.sources).every(id=>combination.includes(id)))) errors.push(`${path}.allowedSourceCombinations[${i}]: 与显式禁止并列规则矛盾`);
      }
    }
  }
  for(const scenario of context.scenarios ?? []) validateEnabledScenario(scenario,maps,errors);
  return errors;
}

function validateEnabledScenario(scenario: Scenario, maps: Record<typeof collections[number],Map<string,Obj>>, errors: string[]): void {
  const config=scenario.fivePrevention, at=`scenario[${scenario.id}].fivePrevention`;
  if(config===undefined) return;
  if(!object(config)||typeof config.enabled!=='boolean') { errors.push(`${at}.enabled: 必须是明确布尔值`); return; }
  const allowedConfig=config.enabled ? ['enabled','deviceIds','regionIds','permitMode','ticketId','initialState','initialFaults'] : ['enabled'];
  for(const field of Object.keys(config)) if(!allowedConfig.includes(field)) errors.push(`${at}.${field}: 未知启用字段`);
  if(!config.enabled) return;
  const deviceIds=Array.isArray(config.deviceIds)?config.deviceIds:[],regionIds=Array.isArray(config.regionIds)?config.regionIds:[];
  if(!deviceIds.length||new Set(deviceIds).size!==deviceIds.length||deviceIds.some(id=>!maps.devices.has(id))) errors.push(`${at}.deviceIds: 启用设备为空、重复或未知`);
  if(!regionIds.length||new Set(regionIds).size!==regionIds.length||regionIds.some(id=>!maps.regions.has(id))) errors.push(`${at}.regionIds: 启用区域为空、重复或未知`);
  const expectedRegions=new Set(deviceIds.flatMap(id=>array(maps.devices.get(id)?.regionIds)));
  if([...expectedRegions].some(id=>!regionIds.includes(id))||regionIds.some(id=>!expectedRegions.has(id))) errors.push(`${at}.regionIds: 必须准确覆盖启用设备区域`);
  if(!['FREE','TICKET_PRACTICE','STRICT'].includes(config.permitMode)) errors.push(`${at}.permitMode: 非法授权模式`);
  if(config.permitMode!=='FREE'&&(!config.ticketId||!maps.tickets.has(config.ticketId))) errors.push(`${at}.ticketId: 按票模式必须提供已配置操作票`);
  const ticket=maps.tickets.get(config.ticketId ?? '');
  if(ticket && array(ticket.steps).some((step:Obj)=>!deviceIds.includes(step.deviceId)||array(step.regionIds).some((id:string)=>!regionIds.includes(id)))) errors.push(`${at}.ticketId: 操作票引用未启用设备/区域`);
  if(config.initialFaults!==undefined) {
    const ids=new Set<string>();
    if(!Array.isArray(config.initialFaults))errors.push(`${at}.initialFaults: 必须为故障定义数组`);
    else for(const fault of config.initialFaults) {
      if(!object(fault) || !text(fault.id) || ids.has(fault.id) || !text(fault.targetId) || !['POSITION_MISMATCH','LOCK_JAM','VOLTAGE_TOOL_FAILURE','INDICATOR_FAILURE'].includes(fault.kind) || Object.keys(fault).some(k=>!['id','targetId','kind'].includes(k))) {errors.push(`${at}.initialFaults: 非法或重复故障`);continue;}
      ids.add(fault.id);
      const scopedTargets=new Set([...config.deviceIds,...config.regionIds,...Object.keys(config.initialState?.isolationDevices??{}),...Object.keys(config.initialState?.earthingDevices??{}),...Object.keys(config.initialState?.voltageTools??{}),...[...maps.voltageTestPoints.values()].filter(p=>regionIds.includes(p.regionId)).map(p=>p.id)]);
      if(!scopedTargets.has(fault.targetId))errors.push(`${at}.initialFaults: 故障目标超出课程范围`);
    }
  }
  const initial=config.initialState;
  if(!object(initial)) { errors.push(`${at}.initialState: 启用五防必须提供完整机构/工具初态`);return; }
  const expected:Record<string,string[]>={isolationDevices:deviceIds.flatMap(id=>array(maps.devices.get(id)?.isolationDeviceIds)),earthingDevices:deviceIds.flatMap(id=>array(maps.devices.get(id)?.earthingDeviceIds)),compartments:deviceIds.flatMap(id=>array(maps.devices.get(id)?.compartmentIds)),voltageTools:[...maps.voltageTools.keys()],portableEarths:[...maps.portableEarths.keys()],keys:[]};
  const targets=new Set([...expected.isolationDevices,...expected.earthingDevices,...expected.compartments,...expected.compartments.map(id=>maps.compartments.get(id)?.doorId)]);
  const keyIds=new Set([...maps.keys.values()].filter(k=>array(k.lockIds).some((id:string)=>targets.has(id))).map(k=>k.id));
  for(let n=0;n<maps.keyExchanges.size;n++) for(const x of maps.keyExchanges.values()) if(array(x.keyIds).some((id:string)=>keyIds.has(id))) for(const id of array(x.keyIds)) keyIds.add(id);
  expected.keys=[...keyIds];
  const pos=['OPEN','CLOSED','INTERMEDIATE','MOVING','UNKNOWN'], earth=['OPEN','CLOSED','MOVING','UNKNOWN'];
  for(const [name,ids] of Object.entries(expected)) {
    const records=Reflect.get(initial,name),path=`${at}.initialState.${name}`;
    if(!object(records)) { errors.push(`${path}: 缺少完整记录`);continue; }
    for(const id of ids) if(!object(records[id])) errors.push(`${path}[${id}]: 缺少启用对象初态（不能默认为安全）`);
    for(const [id,state] of Object.entries(records)) {
      const p=`${path}[${id}]`;
      if(!ids.includes(id)) { errors.push(`${p}: 非启用对象或未知ID`);continue; }
      if(!object(state)) continue;
      const stateFields:Record<string,string[]>={isolationDevices:['position','auxiliaryPosition','jammed'],earthingDevices:['position','auxiliaryPosition','handle','handleOwnerId','jammed'],compartments:['door','locked','occupantIds','shutter'],keys:['location','position','lost'],voltageTools:['condition','ownerId','regionId','preCheck','postCheck','conditionRevision','inspectionSequence'],portableEarths:['groundEnd','groundPointId','conductors','ownerId','workId']};
      for(const field of Object.keys(state)) if(!['id','revision',...stateFields[name]].includes(field)) errors.push(`${p}.${field}: 未知初态字段或不可恢复的运动`);
      if(state.id!==id||!Number.isSafeInteger(state.revision)||state.revision<0) errors.push(`${p}: id/revision非法`);
      if(name==='isolationDevices'&&(!pos.includes(state.position)||!pos.includes(state.auxiliaryPosition)||typeof state.jammed!=='boolean')) errors.push(`${p}: 隔离本体/辅助位置或卡阻初态不完整`);
      if(name==='earthingDevices'&&(!earth.includes(state.position)||!earth.includes(state.auxiliaryPosition)||state.motion!==undefined)) errors.push(`${p}: 地刀初态不得含缺失位置或无剩余任务的运动`);
      if(name==='earthingDevices'&&maps.earthingDevices.get(id)?.handleRequired&&typeof state.jammed!=='boolean') errors.push(`${p}.jammed: 新地刀卡阻事实必须明确`);
      if(name==='earthingDevices'&&maps.earthingDevices.get(id)?.handleRequired&&(!['STOWED','INSERTED','UNKNOWN'].includes(state.handle)||state.handleOwnerId!==null&&!text(state.handleOwnerId))) errors.push(`${p}.handle: 手柄位置/占用初态必须明确`);
      if(name==='voltageTools') for(const field of ['conditionRevision','inspectionSequence']) if(state[field]!==undefined&&(!Number.isSafeInteger(state[field])||state[field]<0)) errors.push(`${p}.${field}: 必须是非负整数`);
      if(name==='compartments') {
        if(!['OPEN','CLOSED','UNKNOWN'].includes(state.door)||![true,false,'UNKNOWN'].includes(state.locked)||!Array.isArray(state.occupantIds)||state.occupantIds.some((v:unknown)=>!text(v))) errors.push(`${p}: 门/锁/人员初态不完整`);
        if(state.shutter!==undefined&&!['OPEN','CLOSED','UNKNOWN'].includes(state.shutter)) errors.push(`${p}.shutter: 非法活门状态`);
        if(maps.compartments.get(id)?.shutterRequired&&!['OPEN','CLOSED','UNKNOWN'].includes(state.shutter)) errors.push(`${p}.shutter: 必需活门状态缺失`);
      }
      if(name==='keys'&&(!text(state.location)||(!['OPERATOR','STORAGE'].includes(state.location)&&!array(maps.keys.get(id)?.lockIds).includes(state.location))||(!['OPERATOR','STORAGE'].includes(state.location)&&!maps.keyExchanges.has(state.location)&&!maps.doors.has(state.location)&&!maps.compartments.has(state.location)&&!maps.isolationDevices.has(state.location)&&!maps.earthingDevices.has(state.location))||!['LOCKED','RELEASED','UNKNOWN'].includes(state.position)||typeof state.lost!=='boolean')) errors.push(`${p}: 钥匙位置/锁位/遗失初态不完整`);
      if(name==='voltageTools'&&(!['SERVICEABLE','FAULTED','UNKNOWN'].includes(state.condition)||state.regionId!==null&&!regionIds.includes(state.regionId)||state.ownerId!==null&&!text(state.ownerId)||!['PASSED','FAILED','NOT_DONE'].includes(state.preCheck)||!['PASSED','FAILED','NOT_DONE'].includes(state.postCheck))) errors.push(`${p}: 验电工具初态不完整或越界`);
      if(name==='voltageTools'&&(state.preCheck==='PASSED'||state.postCheck==='PASSED')) errors.push(`${p}: 源初态不能预置自检合格，必须由正式动作记录`);
      if(name==='portableEarths') {
        if(!['CONNECTED','DISCONNECTED','UNKNOWN'].includes(state.groundEnd)||!object(state.conductors)||state.ownerId!==null&&!text(state.ownerId)||state.workId!==null&&!text(state.workId)) errors.push(`${p}: 地线接地端/归属/作业初态不完整`);
        for(const phase of array(maps.portableEarths.get(id)?.phases)) {
          const c=state.conductors?.[phase];
          if(!object(c)||!['CONNECTED','DISCONNECTED','UNKNOWN'].includes(c.state)) errors.push(`${p}.conductors.${phase}: 缺少明确导体连接事实`);
          else if(c.state==='CONNECTED'&&(!regionIds.includes(c.regionId)||maps.earthingPoints.get(c.earthingPointId)?.regionId!==c.regionId)) errors.push(`${p}.conductors.${phase}: 连接区域/接地点非法`);
        }
        if(state.groundEnd==='CONNECTED'&&!array(maps.portableEarths.get(id)?.earthingPointIds).includes(state.groundPointId)) errors.push(`${p}.groundPointId: 接地端必须使用套件允许的接地点`);
      }
    }
  }
  for(const key of Object.keys(initial)) if(!Object.keys(expected).includes(key)) errors.push(`${at}.initialState.${key}: 初态不能预置验电合格/授权或未知安全字段`);
}
