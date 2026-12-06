/** 无副作用五防判定基础；预检和提交调用同一current/candidate判定，不写工具/授权。 */
import type { Action, GlobalState } from '../types';
import type { FivePreventionConfig, FivePreventionEvaluation, FivePreventionId, SafetyAction, SafetyBasis, SafetyConclusion, SafetyDiagnostic, SafetyEvaluationContext, ScenarioFivePrevention } from '../types/FivePrevention';
import type { TopologyConfig } from '../types';
import { SafetyTopology } from './SafetyTopology';
import { voltageEvidenceStatus } from './VoltageTestEngine';
const teachingBasis: SafetyBasis = { source: 'teaching', referenceId: 'five-prevention-runtime', statement: '配置图上的虚拟教学闭锁，不表示现场硬件已安装或认证。', verified: false };
const energizing = new Set(['BREAKER_CLOSE','CLOSE','SWITCH_CLOSE','BREAKER_RACK_IN','RACK_IN','ATS_SET_SOURCE','ATS_CLOSE_OUTPUT','ATS_INTERNAL_COMMIT','ISOLATION_CLOSE']);
export class FivePreventionEngine {
  private readonly safetyTopology?: SafetyTopology;
  constructor(private readonly topology: TopologyConfig, private readonly definition?: FivePreventionConfig, private readonly scope?: ScenarioFivePrevention) {
    if (definition) this.safetyTopology = new SafetyTopology(topology, definition);
  }
  private diagnostic(prevention: FivePreventionId, conclusion: SafetyConclusion, reasonCode: string, message: string, regionIds: string[] = [], deviceIds: string[] = []): SafetyDiagnostic {
    const rule = this.definition?.rules.find(candidate => candidate.prevention === prevention && (!regionIds.length || candidate.regionIds.some(id => regionIds.includes(id))));
    return { ruleId: rule?.id ?? `${prevention}:${reasonCode}`, prevention, conclusion, reasonCode, message, regionIds, deviceIds, basis: rule?.basis ?? teachingBasis };
  }
  private result(diagnostics: SafetyDiagnostic[]): FivePreventionEvaluation {
    const unique = diagnostics.filter((item, index) => diagnostics.findIndex(other => other.ruleId === item.ruleId && other.reasonCode === item.reasonCode && other.regionIds.join('|') === item.regionIds.join('|')) === index);
    const primary = unique.find(item => item.conclusion === 'BLOCK') ?? unique.find(item => item.conclusion === 'UNKNOWN');
    return { conclusion: primary?.conclusion ?? 'ALLOW', ...(primary ? { primary } : {}), diagnostics: unique };
  }
  rejection(prevention: FivePreventionId, conclusion: 'BLOCK' | 'UNKNOWN', reasonCode: string, message: string, deviceIds: string[], regionIds: string[]): FivePreventionEvaluation {
    return this.result([this.diagnostic(prevention, conclusion, reasonCode, message, regionIds, deviceIds)]);
  }
  evaluate(action: Action | SafetyAction, current: GlobalState, candidate: GlobalState, context: SafetyEvaluationContext): FivePreventionEvaluation {
    if (!this.scope?.enabled) return { conclusion: 'NOT_APPLICABLE', diagnostics: [this.diagnostic('FP1', 'NOT_APPLICABLE', 'FIVE_PREVENTION_DISABLED', '当前课程未启用五防，不据此宣称五防合格。')] };
    if (!this.definition || !this.safetyTopology || !current.safety?.enabled || !candidate.safety?.enabled) return this.result([this.diagnostic('FP1', 'UNKNOWN', 'SAFETY_STATE_MISSING', '启用课程缺少完整安全定义或运行状态。')]);
    const safety = current.safety;
    if (![safety.isolationDevices, safety.earthingDevices, safety.portableEarths, safety.compartments, safety.voltageTools, safety.regions, safety.voltageTests].every(value => value && typeof value === 'object')) return this.result([this.diagnostic('FP1', 'UNKNOWN', 'SAFETY_STATE_INCOMPLETE', '安全运行状态不完整，无法证明动作安全。')]);
    const diagnostics: SafetyDiagnostic[] = [];
    const actual = this.safetyTopology.project(current), next = this.safetyTopology.project(candidate);
    const targetId='breakerId'in action?action.breakerId:'switchId'in action?action.switchId:'atsId'in action?action.atsId:'isolationDeviceId'in action?action.isolationDeviceId:'earthingDeviceId'in action?action.earthingDeviceId:'compartmentId'in action?action.compartmentId:'deviceId'in action?action.deviceId:undefined;
    const explicitRegions='regionId'in action?[action.regionId]:'pointId'in action?[this.definition.voltageTestPoints.find(point=>point.id===action.pointId)?.regionId]:'earthingPointId'in action?[this.definition.earthingPoints.find(point=>point.id===action.earthingPointId)?.regionId]:'isolationDeviceId'in action?this.definition.isolationDevices.find(device=>device.id===action.isolationDeviceId)?.regionIds??[]:'earthingDeviceId'in action?this.definition.earthingDevices.find(device=>device.id===action.earthingDeviceId)?.regionIds??[]:[];
    const relevantRegions=this.scope.regionIds.filter(id=>explicitRegions.includes(id)||next.regions[id]?.dependencyDeviceIds.includes(targetId??'')||this.definition!.devices.some(device=>device.id===targetId&&device.regionIds.includes(id))||this.definition!.compartments.some(compartment=>compartment.id===targetId&&compartment.accessibleRegionIds.includes(id)));
    const active=new Set<FivePreventionId>();
    if(context.inputKind==='CONTROLLABLE_COMMAND') {
      if(energizing.has(action.type)) {active.add('FP1');active.add('FP4');active.add('FP5');}
      if(['BREAKER_OPEN','OPEN','SWITCH_OPEN'].includes(action.type))active.add('FP1');
      if('isolationDeviceId'in action||['BREAKER_RACK_IN','BREAKER_RACK_OUT','RACK_IN','RACK_OUT'].includes(action.type)) active.add('FP2');
      if(action.type==='EARTHING_CLOSE'||action.type==='PORTABLE_EARTH_PHASE_CONNECT') active.add('FP3');
      if(['COMPARTMENT_UNLOCK','COMPARTMENT_OPEN','COMPARTMENT_ENTER'].includes(action.type)) active.add('FP5');
    }
    const evaluated=new Set<string>(),visiting=new Set<string>();
    const configured=(rule:NonNullable<FivePreventionConfig['rules']>[number]):void=>{
      if(evaluated.has(rule.id))return;
      if(visiting.has(rule.id)){diagnostics.push({...this.diagnostic(rule.prevention,'UNKNOWN','RULE_DEPENDENCY_CYCLE','安全规则依赖循环，不能放行。',rule.regionIds,rule.deviceIds),ruleId:rule.id,basis:rule.basis});return;}
      visiting.add(rule.id);
      for(const id of rule.requiresRuleIds){const required=this.definition!.rules.find(candidate=>candidate.id===id);if(required)configured(required);else diagnostics.push({...this.diagnostic(rule.prevention,'UNKNOWN','RULE_DEPENDENCY_MISSING','安全规则依赖缺失。',rule.regionIds,rule.deviceIds),ruleId:rule.id,basis:rule.basis});}
      for(const condition of rule.conditions){
        const state=rule.prevention==='FP4'?candidate:current,safety=state.safety;
        const fact=state.breakers[condition.targetId]??state.switches[condition.targetId]??state.ats[condition.targetId]??(safety?.enabled?(safety.isolationDevices[condition.targetId]??safety.earthingDevices[condition.targetId]??safety.compartments[condition.targetId]??safety.keys[condition.targetId]??safety.voltageTools[condition.targetId]):undefined);
        const value=condition.field.split('.').reduce<unknown>((value,key)=>value&&typeof value==='object'&&!['__proto__','prototype','constructor'].includes(key)?(value as Record<string,unknown>)[key]:undefined,fact);
        if(value===undefined||value!==condition.equals)diagnostics.push({ruleId:rule.id,prevention:rule.prevention,conclusion:value===undefined?'UNKNOWN':'BLOCK',reasonCode:value===undefined?'CONFIGURED_SAFETY_FACT_UNKNOWN':'CONFIGURED_SAFETY_REQUIREMENT',message:value===undefined?'配置联锁依赖的事实未知，不能放行。':'配置的跨设备安全条件尚未满足。',deviceIds:[...rule.deviceIds],regionIds:[...rule.regionIds],basis:rule.basis});
      }
      visiting.delete(rule.id);evaluated.add(rule.id);
    };
    for(const rule of this.definition.rules)if(active.has(rule.prevention)&&(rule.deviceIds.includes(targetId??'')||rule.regionIds.some(id=>relevantRegions.includes(id))))configured(rule);
    const requireRegionDead = (regionId: string, prevention: FivePreventionId) => {
      const view = actual.regions[regionId];
      if (!view || view.voltage === 'UNKNOWN') diagnostics.push(this.diagnostic(prevention, 'UNKNOWN', 'REGION_VOLTAGE_UNKNOWN', '区域存在未知来电路径或边界，不能按无电放行。', [regionId]));
      else if (view.voltage === 'LIVE') diagnostics.push({ ...this.diagnostic(prevention, 'BLOCK', 'REGION_LIVE', '区域仍有可达电源，禁止当前危险动作。', [regionId]), paths: view.reachableSources });
    };
    const requireIsolation = (ids: string[], prevention: FivePreventionId, regions: string[]) => {
      for (const id of ids) {
        const fact = current.safety!.enabled ? current.safety!.isolationDevices[id] : undefined;
        const unknown = !fact || ['UNKNOWN','INTERMEDIATE','MOVING'].includes(fact.position) || ['UNKNOWN','INTERMEDIATE','MOVING'].includes(fact.auxiliaryPosition);
        if (unknown) diagnostics.push(this.diagnostic(prevention, 'UNKNOWN', 'ISOLATION_NOT_PROVEN', '隔离位置未可靠确认。', regions, [id]));
        else if (fact.position !== 'OPEN' || fact.auxiliaryPosition !== 'OPEN' || fact.jammed) diagnostics.push(this.diagnostic(prevention, 'BLOCK', 'ISOLATION_REQUIRED', '必须完成指定隔离并确认到位。', regions, [id]));
      }
    };
    const requireEvidence = (regionId: string, prevention: FivePreventionId) => {
      const status=voltageEvidenceStatus(this.definition!,safety,regionId,context);
      if(status!=='VALID') diagnostics.push({...this.diagnostic(prevention,status==='MISSING'?'BLOCK':'UNKNOWN',status==='STALE'?'VOLTAGE_EVIDENCE_STALE':status==='UNKNOWN'?'VOLTAGE_EVIDENCE_UNKNOWN':'VOLTAGE_EVIDENCE_REQUIRED',status==='STALE'?'验电证据已过期或安全边界已变化，必须重新完成检测。':status==='UNKNOWN'?'工具或检测结果不可靠，不能作为无电证据。':'必须显式完成覆盖本区域的有效验电；指示灯或断路器位置不代替验电。',[regionId]),evidenceStatus:status});
    };
    if (action.type === 'EARTHING_CLOSE') {
      const device = this.definition.earthingDevices.find(item => item.id === action.earthingDeviceId);
      if (!device) diagnostics.push(this.diagnostic('FP3', 'UNKNOWN', 'UNKNOWN_EARTHING_DEVICE', '接地设备未配置。', [], [action.earthingDeviceId]));
      else { for (const region of device.regionIds) { requireRegionDead(region, 'FP3'); if (device.requiresVoltageTest) requireEvidence(region, 'FP3'); } requireIsolation(device.requiredIsolationDeviceIds, 'FP3', device.regionIds); }
    }
    if (action.type === 'PORTABLE_EARTH_PHASE_CONNECT') {
      const point = this.definition.earthingPoints.find(item => item.id === action.earthingPointId);
      const kit = this.definition.portableEarths.find(item => item.id === action.kitId);
      if (!point || !kit) diagnostics.push(this.diagnostic('FP3', 'UNKNOWN', 'UNKNOWN_GROUNDING_TARGET', '接地工具或接地点未配置。'));
      else {
        requireRegionDead(point.regionId, 'FP3');
        if (kit.requiresVoltageTest) requireEvidence(point.regionId, 'FP3');
        const state = current.safety.portableEarths[kit.id];
        if (!state || state.groundEnd === 'UNKNOWN') diagnostics.push(this.diagnostic('FP3', 'UNKNOWN', 'GROUND_END_UNKNOWN', '接地端状态未知。', [point.regionId], [kit.id]));
        else if (kit.groundFirst && state.groundEnd !== 'CONNECTED') diagnostics.push(this.diagnostic('FP3', 'BLOCK', 'GROUND_END_REQUIRED', '按教学配置先连接接地端，再连接导体端。', [point.regionId], [kit.id]));
      }
    }
    if (energizing.has(action.type)||context.inputKind==='EXTERNAL_FACT'||context.inputKind==='DEVICE_FAULT') for (const regionId of this.scope.regionIds) {
      const view = next.regions[regionId];
      if(context.inputKind==='CONTROLLABLE_COMMAND'&&targetId&&!view?.dependencyDeviceIds.includes(targetId)&&actual.regions[regionId]?.voltage===view?.voltage)continue;
      const configuredParallel=[...(this.topology.conflictRules??[]).map(rule=>({...rule,basis:teachingBasis})),...(this.definition.sourceConflictRules??[]).map(rule=>({sources:rule.sources,ruleId:rule.id,basis:rule.basis}))];
      const parallelRules=[...new Map(configuredParallel.map(rule=>[JSON.stringify([...rule.sources].sort()),rule])).values()];
      let parallelBlocked=false;
      for(const rule of parallelRules)if(view&&rule.sources.every(id=>view.reachableSources.some(path=>path.sourceId===id))) {
        parallelBlocked=true;
        const confirmed=rule.sources.every(id=>view.reachableSources.some(path=>path.sourceId===id&&path.certainty==='CONFIRMED'));
        diagnostics.push({...this.diagnostic('FP1',confirmed?'BLOCK':'UNKNOWN','FORBIDDEN_PARALLEL_SOURCES','候选安全图出现配置禁止的电源并列；先断开对应路径。',[regionId]),ruleId:rule.ruleId,basis:rule.basis,paths:view.reachableSources.filter(path=>rule.sources.includes(path.sourceId))});
      }
      if(view&&view.reachableSources.length>1&&!parallelBlocked) {
        const ids=view.reachableSources.map(path=>path.sourceId).sort(),allowed=this.definition.parallelPolicy?.allowedSourceCombinations?.some(combination=>JSON.stringify([...combination].sort())===JSON.stringify(ids));
        const uncertain=view.reachableSources.some(path=>path.certainty==='POSSIBLE');
        if(!allowed||uncertain) diagnostics.push({...this.diagnostic('FP1',uncertain||!this.definition.parallelPolicy?'UNKNOWN':'BLOCK',allowed?'PARALLEL_PATH_UNKNOWN':'PARALLEL_NOT_PERMITTED',allowed?'并列许可存在，但导通路径尚不可靠确定。':'当前教学配置未声明此电源组合的并列能力，不能默认允许。',[regionId]),paths:view.reachableSources,...(this.definition.parallelPolicy?.basis?{basis:this.definition.parallelPolicy.basis}:{})});
      }
      if (view?.groundedBy.length && view.voltage !== 'DEAD') diagnostics.push({ ...this.diagnostic('FP4', view.voltage === 'UNKNOWN' || view.groundedBy.every(id => view.unknownGroundingIds.includes(id)) ? 'UNKNOWN' : 'BLOCK', 'GROUNDING_ON_CANDIDATE_PATH', '候选送电路径接触仍在使用或状态未知的接地设备。', [regionId], view.groundedBy), paths: view.reachableSources });
      const occupants = this.definition.compartments.filter(compartment => compartment.accessibleRegionIds.includes(regionId)).filter(compartment => {
        const fact = current.safety!.enabled ? current.safety!.compartments[compartment.id] : undefined;
        return fact?.door === 'OPEN' || fact?.door === 'MOVING' || fact?.door === 'UNKNOWN' || fact?.doorObservation === 'UNKNOWN' || !!fact?.occupantIds.length;
      });
      if (view && view.voltage !== 'DEAD' && occupants.length) diagnostics.push(this.diagnostic('FP5', view.voltage === 'UNKNOWN' ? 'UNKNOWN' : 'BLOCK', 'ACCESS_ON_CANDIDATE_PATH', '候选送电区域仍有开放隔室或人员，禁止送电。', [regionId], occupants.map(item => item.id)));
    }
    if ('compartmentId' in action) {
      const definition = this.definition.compartments.find(item => item.id === action.compartmentId), fact = current.safety.compartments[action.compartmentId];
      if (!definition || !fact) diagnostics.push(this.diagnostic('FP5', 'UNKNOWN', 'UNKNOWN_COMPARTMENT', '隔室状态或定义缺失。', [], [action.compartmentId]));
      else if (['COMPARTMENT_UNLOCK','COMPARTMENT_OPEN','COMPARTMENT_ENTER'].includes(action.type)) {
        if (fact.doorObservation === 'UNKNOWN') diagnostics.push(this.diagnostic('FP5', 'UNKNOWN', 'DOOR_OBSERVATION_UNKNOWN', '门位置观测故障，不能按已知安全位置放行。', definition.accessibleRegionIds, [definition.id]));
        for (const regionId of definition.accessibleRegionIds) { requireRegionDead(regionId, 'FP5'); if (definition.requiresVoltageTest) requireEvidence(regionId, 'FP5'); }
        if (definition.requiresEarthing) for (const regionId of definition.accessibleRegionIds) {
          const view = actual.regions[regionId];
          const knownEarth = this.definition.earthingDevices.some(device => device.regionIds.includes(regionId) && safety.earthingDevices[device.id]?.position === 'CLOSED' && safety.earthingDevices[device.id]?.auxiliaryPosition === 'CLOSED')
            || this.definition.portableEarths.some(kit => { const fact = safety.portableEarths[kit.id]; return fact?.groundEnd === 'CONNECTED' && kit.phases.every(phase => { const connection = fact.conductors[phase]; return connection?.state === 'CONNECTED' && connection.regionId === regionId; }); });
          if (!knownEarth) diagnostics.push(this.diagnostic('FP5', view?.unknownGroundingIds.length ? 'UNKNOWN' : 'BLOCK', 'WORKING_EARTHING_REQUIRED', '进入作业隔室前必须完成该区域规定的工作接地。', [regionId], [definition.id]));
        }
        requireIsolation(definition.requiresIsolationDeviceIds, 'FP5', definition.accessibleRegionIds);
        if (definition.shutterRequired && fact.shutter !== 'CLOSED') diagnostics.push(this.diagnostic('FP5', fact.shutter === undefined || fact.shutter === 'UNKNOWN' ? 'UNKNOWN' : 'BLOCK', 'SHUTTER_NOT_CLOSED', '适用活门尚未可靠关闭。', definition.accessibleRegionIds, [definition.id]));
      } else if (action.type === 'COMPARTMENT_CLOSE' && fact.occupantIds.length) diagnostics.push(this.diagnostic('FP5', 'BLOCK', 'COMPARTMENT_OCCUPIED', '人员尚未退出隔室，不能关闭。', definition.accessibleRegionIds, [definition.id]));
    }
    // 外部来电是事实而不是可控合闸；接受事实并显式返回危险，交事件层报警，不吞掉电源。
    if (context.inputKind === 'EXTERNAL_FACT' || context.inputKind === 'DEVICE_FAULT') {
      const hazards = Object.values(next.regions).filter(view => this.scope!.enabled && this.scope!.regionIds.includes(view.regionId) && view.dangerousOverlap)
        .map(view => ({ ...this.diagnostic('FP4', view.voltage === 'LIVE' ? 'BLOCK' : 'UNKNOWN', 'EXTERNAL_SUPPLY_HAZARD', '外部来电已产生接地危险，事实必须保留并报警。', [view.regionId], view.groundedBy), paths: view.reachableSources }));
      return { conclusion: 'ALLOW', diagnostics: [], physicalHazards: this.result([...diagnostics, ...hazards]).diagnostics };
    }
    return this.result(diagnostics);
  }
}
export default FivePreventionEngine;
