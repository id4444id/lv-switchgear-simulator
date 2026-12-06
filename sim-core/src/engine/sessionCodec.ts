import {TeachingMeasurementRuntime} from './TeachingMeasurementRuntime';
import {CaseDiagnosticEngine} from './CaseDiagnosticEngine';
import { validateDiagnosticSnapshot } from './diagnosticSessionCodec';
/** 会话加载边界：校验完成前不触碰运行器、时钟或待执行任务。 */
import { GlobalState, Scenario, SessionSnapshot, SourceType, FivePreventionConfig, SafetyTopologyView } from '../types';
import { FaultDefinition } from './FaultEngine';
import { validateCabinets, getCabinetMechanismSpec } from '../models/CabinetMechanism';
import { validateEventStream } from '../types/events';
import { atsTransferPhase } from '../models/ATS_ASCO_BYPASS';
import { validateCourseRunnerState } from './CourseRunner';
import { SESSION_SCHEMA_VERSION } from './sessionSchema';
import { validateSafetySnapshot } from './safetySessionCodec';

export interface SessionValidationContext {
  teachingMeasurements?: import('../types/TeachingMeasurements').TeachingMeasurementConfig;
  caseMaterials?: import('../types/DiagnosticCases').CaseMaterials;
  configVersion: string;
  configDigest?: string;
  allowedSources?: readonly string[];
  allowedSourceFields?: readonly string[];
  cabinetSpecForDevice?: (id: string) => ReturnType<typeof getCabinetMechanismSpec>;
  mode: 'demo' | 'practice' | 'exam';
  initialState: GlobalState;
  scenario: Scenario;
  serviceIds: string[];
  faultDefinitions: FaultDefinition[];
  fivePrevention?: FivePreventionConfig;
  safetyProjection?: (state:GlobalState)=>SafetyTopologyView;
}

type Obj = Record<string, unknown>;
function invalid(path: string, message: string): never { throw new Error(`会话快照损坏 ${path}: ${message}`); }
function object(value: unknown, path: string): Obj {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(path, '必须为对象');
  return value as Obj;
}
function list(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) invalid(path, '必须为数组');
  return value;
}
function text(value: unknown, path: string): string {
  if (typeof value !== 'string' || !value) invalid(path, '必须为非空字符串');
  return value;
}
function number(value: unknown, path: string, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || (integer && !Number.isSafeInteger(value))) invalid(path, '必须为有限非负' + (integer ? '整数' : '数'));
  return value;
}
function bool(value: unknown, path: string): void { if (typeof value !== 'boolean') invalid(path, '必须为布尔值'); }
function oneOf(value: unknown, values: readonly unknown[], path: string): void { if (!values.includes(value)) invalid(path, '非法枚举'); }
function uniqueStrings(value: unknown, path: string, allowed?: string[]): string[] {
  const values = list(value, path).map((v, i) => text(v, `${path}[${i}]`));
  if (new Set(values).size !== values.length) invalid(path, '存在重复标识');
  if (allowed && values.some(v => !allowed.includes(v))) invalid(path, '引用不存在');
  return values;
}
function finiteTree(value: unknown, path: string, ancestors = new Set<object>()): void {
  if (typeof value === 'number' && !Number.isFinite(value)) invalid(path, '数值非有限');
  if (typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') invalid(path, '必须为 JSON 数据');
  if (value && typeof value === 'object') {
    if (ancestors.has(value)) invalid(path, '循环引用');
    ancestors.add(value);
    for (const [key, child] of Object.entries(value)) finiteTree(child, `${path}.${key}`, ancestors);
    ancestors.delete(value);
  }
}
function exactIds(value: unknown, expected: string[], path: string): Obj {
  const map = object(value, path);
  if (Object.keys(map).length !== expected.length || expected.some(id => !Object.prototype.hasOwnProperty.call(map, id))) invalid(path, '设备/配置标识不匹配');
  return map;
}

/** schema 1 缺少柜内机构与工具占用，无法无损迁移，必须明确拒绝。
 * schema 2 早期存档的可选元数据在恢复端使用明确默认值；不猜测设备事实。
 */
export function migrateSessionSnapshot(value: unknown, context?: SessionValidationContext): SessionSnapshot {
  const raw = object(value, '$');
  if (raw.schemaVersion !== SESSION_SCHEMA_VERSION && !(raw.schemaVersion === 3 && context && context.scenario.diagnostics?.enabled !== true) && !(raw.schemaVersion === 2 && context && context.scenario.fivePrevention?.enabled !== true && context.scenario.diagnostics?.enabled !== true)) throw new Error(`会话快照 schema 版本不兼容（期望 ${SESSION_SCHEMA_VERSION}；v2仅可迁移明确未启用五防的旧课程，实际 ${raw.schemaVersion ?? '缺失'}）`);
  finiteTree(raw, '$');
  const migrated = JSON.parse(JSON.stringify(raw)) as SessionSnapshot;
  if (raw.schemaVersion === 3) { if (raw.diagnostic !== undefined) invalid('diagnostic', 'v3不能迁移诊断状态'); migrated.schemaVersion = SESSION_SCHEMA_VERSION; }
  if (raw.schemaVersion === 2) {
    if (migrated.state.safety?.enabled) invalid('state.safety', 'v2旧课程不能迁移启用安全事实');
    migrated.schemaVersion = SESSION_SCHEMA_VERSION; migrated.state.safety = { enabled: false };
    migrated.recordingStatus = 'LEGACY_LOG_INCOMPLETE';
  }
  return migrated;
}

export function validateSessionSnapshot(value: unknown, context: SessionValidationContext): SessionSnapshot {
  const snapshot = migrateSessionSnapshot(value, context);
  if(context.scenario.teachingMeasurements?.enabled) {
    if(!context.teachingMeasurements || !snapshot.teachingMeasurements || snapshot.teachingMeasurements.simTime!==snapshot.simNow)invalid('teachingMeasurements','缺少配置、状态或时刻不匹配');
    const models=new TeachingMeasurementRuntime(context.teachingMeasurements!,context.scenario.id,{getState:()=>snapshot.state,getSimTime:()=>snapshot.simNow});models.validateState(snapshot.teachingMeasurements!);
  } else if(snapshot.teachingMeasurements!==undefined)invalid('teachingMeasurements','课程未启用模型');
  if(context.scenario.diagnosticCase) {
    if(!context.caseMaterials || !snapshot.diagnosticCase)invalid('diagnosticCase','缺少材料或状态');
    new CaseDiagnosticEngine(context.caseMaterials!,context.scenario.diagnosticCase.seed,context.scenario.diagnosticCase.requiredPhysicalEndpoint?{...context.scenario.diagnosticCase.requiredPhysicalEndpoint,getEndpoint:()=>{const target=context.scenario.diagnosticCase!.requiredPhysicalEndpoint!.targetId;const record=snapshot.diagnostic?.verifications?.[target];return {targetId:target,endpoint:record?.endpoint,verified:!!record};}}:undefined).restoreState(snapshot.diagnosticCase);
  } else if(snapshot.diagnosticCase!==undefined)invalid('diagnosticCase','课程未启用案例');

  if (context.scenario.diagnostics?.enabled) {
    snapshot.diagnostic = validateDiagnosticSnapshot(snapshot.diagnostic);
    for(const record of Object.values(snapshot.diagnostic.maintenance)) if(record.simTime>snapshot.simNow)invalid('diagnostic.maintenance','处置时刻不能在未来');
    for(const diagnosis of snapshot.diagnostic.diagnostic.diagnoses) if(diagnosis.submittedAt>snapshot.simNow)invalid('diagnostic.diagnoses','判断时刻不能在未来');
    for (const verification of Object.values(snapshot.diagnostic.verifications ?? {})) if (verification.verifiedAt > snapshot.simNow) invalid('diagnostic.verifications', '验证时刻不能在未来');
    for (const o of snapshot.diagnostic.measurements.observations) {
      if (o.configDigest !== context.configDigest || o.observedAt > snapshot.simNow || (!context.initialState.breakers[o.targetId] && !context.initialState.switches[o.targetId] && !context.initialState.ats[o.targetId] && !context.initialState.nodes[o.targetId] && !['GEN','UTILITY_A','UTILITY_B'].includes(o.targetId))) invalid('diagnostic.observations', '配置/时间/对象不匹配');
    }
  } else if (snapshot.diagnostic !== undefined) invalid('diagnostic', '课程未启用诊断');
  if (snapshot.course !== undefined) {
    if (!context.scenario.course) invalid('course', '当前场景没有对应课程');
    validateCourseRunnerState(snapshot.course, context.scenario.course!);
  }
  if (snapshot.configVersion !== context.configVersion) throw new Error(`会话快照配置不兼容 configVersion: ${snapshot.configVersion}`);
  if (snapshot.mode !== undefined && snapshot.mode !== context.mode) invalid('mode', '模式不兼容');
  number(snapshot.simNow, 'simNow');
  number(snapshot.score, 'score');
  for (const field of ['stateVersion', 'lastPowerChangeVersion', 'operationEpoch'] as const) if (snapshot[field] !== undefined) number(snapshot[field], field, true);
  if (snapshot.lastPowerChangeVersion !== undefined && snapshot.stateVersion !== undefined && snapshot.lastPowerChangeVersion > snapshot.stateVersion) invalid('lastPowerChangeVersion', '不能超过 stateVersion');
  if (snapshot.running !== undefined) bool(snapshot.running, 'running');
  if (snapshot.elapsedMs !== undefined) number(snapshot.elapsedMs, 'elapsedMs');
  if (snapshot.clock !== undefined) {
    object(snapshot.clock, 'clock'); bool(snapshot.clock.paused, 'clock.paused');
    if (number(snapshot.clock.speed, 'clock.speed') < 0.1) invalid('clock.speed', '必须至少为 0.1');
  }
  const state = object(snapshot.state, 'state');
  validateSafetySnapshot(snapshot.state, context.fivePrevention, context.scenario.fivePrevention, snapshot.simNow, context.configDigest ?? '',context.safetyProjection);
  const initial = context.initialState;
  for (const field of ['nodes', 'breakers', 'switches', 'ats', 'keys'] as const) exactIds(state[field], Object.keys(initial[field]), `state.${field}`);
  number(state.timestamp, 'state.timestamp');
  const gen = object(state.gen, 'state.gen');
  const sources = object(state.sources, 'state.sources');
  const sourceFields = context.allowedSourceFields ?? Object.keys(initial.sources);
  for (const field of Object.keys(sources)) if (!sourceFields.includes(field)) invalid(`state.sources.${field}`, '未配置的电源可用字段');
  for (const field of sourceFields) if (field !== 'gen') bool(sources[field], `state.sources.${field}`);
  const sourceGen = object(sources.gen, 'state.sources.gen');
  for (const [path, value] of [['state.gen', gen], ['state.sources.gen', sourceGen]] as const) {
    for (const key of Object.keys(value)) if (!['phase','failureReason','running','ready'].includes(key)) invalid(`${path}.${key}`, '未知发电机字段');
    if (value.failureReason !== undefined && (value.phase !== 'FAILED' || typeof value.failureReason !== 'string')) invalid(`${path}.failureReason`, '只能是失败阶段的说明文本');
  }
  for (const key of ['running', 'ready']) {
    bool(gen[key], `state.gen.${key}`); bool(sourceGen[key], `state.sources.gen.${key}`);
    if (gen[key] !== sourceGen[key]) invalid(`state.sources.gen.${key}`, '与 state.gen 不一致');
  }
  if (gen.ready && !gen.running) invalid('state.gen', 'ready 时必须 running');
  if (gen.phase !== undefined) {
    oneOf(gen.phase, ['STOPPED','STARTING','RUNNING_NOT_READY','READY','FAILED'], 'state.gen.phase');
    if (gen.running !== ['RUNNING_NOT_READY','READY'].includes(String(gen.phase)) || gen.ready !== (gen.phase === 'READY')) invalid('state.gen.phase', '与运行/就绪状态矛盾');
  }
  if (sourceGen.phase !== gen.phase) invalid('state.sources.gen.phase', '与 state.gen 不一致');
  if (sourceGen.failureReason !== gen.failureReason) invalid('state.sources.gen.failureReason', '与 state.gen 不一致');
  if (snapshot.generatorRuntime !== undefined) {
    const runtime = object(snapshot.generatorRuntime, 'generatorRuntime'); number(runtime.attempt, 'generatorRuntime.attempt', true);
    oneOf(runtime.phase, ['STOPPED','STARTING','RUNNING_NOT_READY','READY','FAILED'], 'generatorRuntime.phase');
    if (gen.phase !== undefined && runtime.phase !== gen.phase) invalid('generatorRuntime.phase', '与设备阶段不一致');
    if (runtime.pending !== undefined) {
      const pending = object(runtime.pending, 'generatorRuntime.pending'); oneOf(pending.kind, ['RUN','READY'], 'generatorRuntime.pending.kind');
      number(pending.remainingMs, 'generatorRuntime.pending.remainingMs');
      if (pending.readyDelayMs !== undefined) number(pending.readyDelayMs, 'generatorRuntime.pending.readyDelayMs');
      if ((pending.kind === 'RUN' && runtime.phase !== 'STARTING') || (pending.kind === 'READY' && runtime.phase !== 'RUNNING_NOT_READY')) invalid('generatorRuntime.pending', '与发电机阶段不一致');
    }
  }
  for (const [id, node] of Object.entries(snapshot.state.nodes)) {
    object(node, `state.nodes.${id}`);
    if (node.id !== id) invalid(`state.nodes.${id}.id`, '与键不一致');
    bool(node.energized, `state.nodes.${id}.energized`); bool(node.conflict, `state.nodes.${id}.conflict`);
    oneOf(node.source, [...(context.allowedSources ?? Object.values(SourceType)), SourceType.NONE], `state.nodes.${id}.source`);
  }
  for (const [id, breaker] of Object.entries(snapshot.state.breakers)) {
    object(breaker, `state.breakers.${id}`);
    if (breaker.id !== id) invalid(`state.breakers.${id}.id`, '与键不一致');
    oneOf(breaker.contact, ['OPEN', 'CLOSED'], `state.breakers.${id}.contact`);
    oneOf(breaker.pos, ['CONNECTED', 'TEST', 'DISCONNECTED'], `state.breakers.${id}.pos`);
    if (breaker.charged !== undefined) bool(breaker.charged, `state.breakers.${id}.charged`);
    if (breaker.spring_energy !== undefined) {
      oneOf(breaker.spring_energy, ['CHARGED', 'DISCHARGED'], `state.breakers.${id}.spring_energy`);
      if (breaker.charged !== undefined && breaker.charged !== (breaker.spring_energy === 'CHARGED')) invalid(`state.breakers.${id}.charged`, '与 spring_energy 不一致');
    }
    if (breaker.trip_state !== undefined) oneOf(breaker.trip_state, ['NOT_TRIPPED', 'TRIPPED'], `state.breakers.${id}.trip_state`);
    if (breaker.protection_indication !== undefined) oneOf(breaker.protection_indication, ['NORMAL', 'TRIPPED'], `state.breakers.${id}.protection_indication`);
    if (breaker.tag_LOTO !== undefined) oneOf(breaker.tag_LOTO, ['ON', 'OFF'], `state.breakers.${id}.tag_LOTO`);
    if (breaker.keySlot && snapshot.state.keys[breaker.keySlot]?.location !== id) invalid(`state.breakers.${id}.keySlot`, '钥匙归属不一致');
  }
  for (const [id, sw] of Object.entries(snapshot.state.switches)) {
    object(sw, `state.switches.${id}`);
    if (sw.id !== id) invalid(`state.switches.${id}.id`, '与键不一致');
    oneOf(sw.contact, ['OPEN', 'CLOSED'], `state.switches.${id}.contact`);
  }
  for (const [id, ats] of Object.entries(snapshot.state.ats)) {
    object(ats, `state.ats.${id}`);
    if (ats.id !== id) invalid(`state.ats.${id}.id`, '与键不一致');
    oneOf(ats.mode, ['AUTO', 'MANUAL'], `state.ats.${id}.mode`);
    oneOf(ats.selectedSource, ['NORMAL', 'EMERGENCY', 'NONE'], `state.ats.${id}.selectedSource`);
    oneOf(ats.bypassHandle, ['AUTO', 'BYPASS', 'ISOLATE'], `state.ats.${id}.bypassHandle`);
    object(ats.contacts, `state.ats.${id}.contacts`);
    for (const field of ['NORMAL_CONTACT', 'EMERG_CONTACT', 'OUTPUT_ISOLATOR'] as const) oneOf(ats.contacts[field], ['OPEN', 'CLOSED'], `state.ats.${id}.contacts.${field}`);
    if (ats.contacts.NORMAL_CONTACT === 'CLOSED' && ats.contacts.EMERG_CONTACT === 'CLOSED') invalid(`state.ats.${id}.contacts`, '两路输入不能同时闭合');
    if (ats.transferPhase !== undefined && ats.transferPhase !== atsTransferPhase(ats)) invalid(`state.ats.${id}.transferPhase`, '与实际接点不一致');
  }
  for (const [id, key] of Object.entries(snapshot.state.keys)) {
    object(key, `state.keys.${id}`);
    if (key.keyId !== id) invalid(`state.keys.${id}.keyId`, '与键不一致');
    uniqueStrings(key.linkedDevices, `state.keys.${id}.linkedDevices`, Object.keys(initial.breakers));
    if (JSON.stringify([...key.linkedDevices].sort()) !== JSON.stringify([...initial.keys[id].linkedDevices].sort())) invalid(`state.keys.${id}.linkedDevices`, '与配置不一致');
    if (key.location !== 'OPERATOR' && (!key.linkedDevices.includes(key.location) || snapshot.state.breakers[key.location]?.keySlot !== id)) invalid(`state.keys.${id}.location`, '钥匙归属不一致');
  }
  exactIds(state.cabinets, Object.keys(initial.cabinets ?? {}), 'state.cabinets');
  validateCabinets(snapshot.state, context.cabinetSpecForDevice);
  uniqueStrings(snapshot.objectiveAchieved, 'objectiveAchieved', context.scenario.objectives.map(o => o.id));
  const eventIds = context.scenario.events.map(e => e.id);
  const triggered = uniqueStrings(snapshot.triggeredEventIds, 'triggeredEventIds', eventIds);
  const pendingIds: string[] = [];
  for (const [i, item] of list(snapshot.pendingEvents, 'pendingEvents').entries()) {
    const pending = object(item, `pendingEvents[${i}]`);
    const id = text(pending.eventId, `pendingEvents[${i}].eventId`);
    const event = context.scenario.events.find(e => e.id === id);
    if (!event || event.type === 'EXTERNAL_TRIGGER' || triggered.includes(id) || pendingIds.includes(id)) invalid(`pendingEvents[${i}].eventId`, '未知、重复或已触发的待执行事件');
    pendingIds.push(id); number(pending.remainingMs, `pendingEvents[${i}].remainingMs`);
  }
  for (const [i, item] of list(snapshot.violations, 'violations').entries()) {
    const violation = object(item, `violations[${i}]`); text(violation.ruleId, `violations[${i}].ruleId`); number(violation.timestamp, `violations[${i}].timestamp`); object(violation.attemptedAction, `violations[${i}].attemptedAction`);
  }
  if (snapshot.operationLog !== undefined) for (const [i, item] of list(snapshot.operationLog, 'operationLog').entries()) {
    const log = object(item, `operationLog[${i}]`);
    number(log.timestamp, `operationLog[${i}].timestamp`); if (log.simTimeMs !== undefined) number(log.simTimeMs, `operationLog[${i}].simTimeMs`);
    text(object(log.action, `operationLog[${i}].action`).type, `operationLog[${i}].action.type`);
    oneOf(log.result, ['ALLOWED', 'BLOCKED'], `operationLog[${i}].result`); oneOf(log.operator, ['TRAINEE', 'SCRIPT', 'SYSTEM'], `operationLog[${i}].operator`);
  }
  for(const [id,breaker] of Object.entries(snapshot.state.breakers)) if(breaker.control_mode!==undefined && !['LOCAL','REMOTE'].includes(breaker.control_mode))invalid(`state.breakers.${id}.control_mode`,'非法控制选择器档位');
  if (snapshot.seenCommandIds !== undefined) {
    const ids = uniqueStrings(snapshot.seenCommandIds, 'seenCommandIds');
    if (ids.length > 24000) invalid('seenCommandIds', '超过会话去重容量 24000');
  }
  if (snapshot.assessment !== undefined) {
    const assessment = object(snapshot.assessment, 'assessment');
    if (number(assessment.score, 'assessment.score') !== snapshot.score) invalid('assessment.score', '与 score 不一致');
    const seen = uniqueStrings(assessment.seenEventIds, 'assessment.seenEventIds'); uniqueStrings(assessment.criticalHits, 'assessment.criticalHits');
    const ids: string[] = [];
    let appliedPenalty = 0;
    for (const [i, item] of list(assessment.entries, 'assessment.entries').entries()) {
      const entry = object(item, `assessment.entries[${i}]`); const event = object(entry.event, `assessment.entries[${i}].event`);
      const id = text(event.eventId, `assessment.entries[${i}].event.eventId`);
      if (ids.includes(id) || !seen.includes(id)) invalid(`assessment.entries[${i}].event.eventId`, '重复或缺少去重标识'); ids.push(id);
      appliedPenalty += number(entry.appliedPenalty, `assessment.entries[${i}].appliedPenalty`);
      number(event.timestamp, `assessment.entries[${i}].event.timestamp`);
      oneOf(event.type, ['VALID_OPERATION', 'VIOLATION', 'CHECK_EVIDENCE', 'FINAL_RESULT', 'NO_CHANGE'], `assessment.entries[${i}].event.type`);
      if (event.penalty !== undefined) number(event.penalty, `assessment.entries[${i}].event.penalty`);
    }
    if (Math.abs(snapshot.score - Math.max(0, context.scenario.scoring.startScore - appliedPenalty)) > 1e-9) invalid('assessment.score', '与累计扣分不一致');
  }
  if (snapshot.generatorRemainingMs !== undefined) {
    number(snapshot.generatorRemainingMs, 'generatorRemainingMs');
    if (!gen.running || gen.ready) invalid('generatorRemainingMs', '发电机不在启动等待状态');
  }
  const recharges = new Set<string>();
  if (snapshot.recharges !== undefined) for (const [i, item] of list(snapshot.recharges, 'recharges').entries()) {
    const task = object(item, `recharges[${i}]`); const id = text(task.breakerId, `recharges[${i}].breakerId`);
    if (!snapshot.state.breakers[id] || recharges.has(id)) invalid(`recharges[${i}].breakerId`, '未知或重复断路器'); recharges.add(id);
    number(task.remainingMs, `recharges[${i}].remainingMs`);
  }
  if (snapshot.faultDefinitions !== undefined) list(snapshot.faultDefinitions, 'faultDefinitions');
  const definitions = snapshot.faultDefinitions ?? context.faultDefinitions;
  const defIds = new Set<string>();
  for (const [i, item] of list(definitions, 'faultDefinitions').entries()) {
    const def = object(item, `faultDefinitions[${i}]`); const id = text(def.id, `faultDefinitions[${i}].id`);
    if (defIds.has(id)) invalid(`faultDefinitions[${i}].id`, '重复故障'); defIds.add(id);
    text(def.title, `faultDefinitions[${i}].title`); text(def.symptom, `faultDefinitions[${i}].symptom`);
    oneOf(def.target, ['controlPower', 'chargeMotor', 'deviceState', 'powerSource'], `faultDefinitions[${i}].target`);
    const target = text(def.targetId, `faultDefinitions[${i}].targetId`);
    if (![...Object.keys(initial.breakers), ...Object.keys(initial.switches), ...Object.keys(initial.ats), ...Object.keys(initial.nodes), 'utilityA', 'utilityB', 'gen'].includes(target)) invalid(`faultDefinitions[${i}].targetId`, '设备或电源引用不存在');
    oneOf(def.mode, ['persist', 'auto'], `faultDefinitions[${i}].mode`); uniqueStrings(def.checks, `faultDefinitions[${i}].checks`);
    if (def.autoClearMs !== undefined) number(def.autoClearMs, `faultDefinitions[${i}].autoClearMs`);
  }
  const faultIds = new Set<string>();
  if (snapshot.faults !== undefined) for (const [i, item] of list(snapshot.faults, 'faults').entries()) {
    const fault = object(item, `faults[${i}]`); const id = text(fault.faultId, `faults[${i}].faultId`);
    if (!defIds.has(id) || faultIds.has(id)) invalid(`faults[${i}].faultId`, '未知或重复故障'); faultIds.add(id);
    number(fault.activatedAtSimMs, `faults[${i}].activatedAtSimMs`); number(fault.activatedVersion, `faults[${i}].activatedVersion`, true);
    if (fault.autoClearRemainingMs !== undefined) number(fault.autoClearRemainingMs, `faults[${i}].autoClearRemainingMs`);
    for (const [checkId, result] of Object.entries(object(fault.checks, `faults[${i}].checks`))) {
      if (!definitions.find(d => d.id === id)!.checks.includes(checkId)) invalid(`faults[${i}].checks.${checkId}`, '检查引用不存在');
      const check = object(result, `faults[${i}].checks.${checkId}`); text(check.result, `faults[${i}].checks.${checkId}.result`); number(check.atVersion, `faults[${i}].checks.${checkId}.atVersion`, true);
    }
  }
  const evidenceIds = new Set<string>();
  if (snapshot.evidence !== undefined) for (const [i, item] of list(snapshot.evidence, 'evidence').entries()) {
    const evidence = object(item, `evidence[${i}]`); const id = text(evidence.stepId, `evidence[${i}].stepId`);
    const step = context.scenario.procedure?.steps.find(s => s.id === id);
    if (!step || evidenceIds.has(id)) invalid(`evidence[${i}].stepId`, '未知或重复步骤'); evidenceIds.add(id);
    if (evidence.deviceId !== step.deviceId) invalid(`evidence[${i}].deviceId`, '与步骤设备不一致');
    number(evidence.stateVersion, `evidence[${i}].stateVersion`, true); number(evidence.timestamp, `evidence[${i}].timestamp`); bool(evidence.accepted, `evidence[${i}].accepted`); object(evidence.value, `evidence[${i}].value`);
    if (snapshot.stateVersion !== undefined && (evidence.stateVersion as number) > snapshot.stateVersion) invalid(`evidence[${i}].stateVersion`, '不能超过 stateVersion');
  }
  const services = snapshot.services ?? [];
  const serviceIds = new Set<string>();
  for (const [i, item] of list(services, 'services').entries()) {
    const service = object(item, `services[${i}]`);
    for (const field of ['confirmed','restarted']) if (service[field] !== undefined) bool(service[field], `services[${i}].${field}`); const id = text(service.branchId, `services[${i}].branchId`);
    if (!context.serviceIds.includes(id) || serviceIds.has(id)) invalid(`services[${i}].branchId`, '未知或重复服务'); serviceIds.add(id);
    oneOf(service.status, ['SUPPLIED', 'PENDING_RECOVERY', 'AVAILABLE', 'INTERRUPTED'], `services[${i}].status`);
    if (service.recoveryRemainingMs !== undefined) number(service.recoveryRemainingMs, `services[${i}].recoveryRemainingMs`);
    if (service.outageSince !== undefined) number(service.outageSince, `services[${i}].outageSince`);
    if (service.fedByCache !== undefined) oneOf(service.fedByCache, ['primary', 'backup', 'none'], `services[${i}].fedByCache`);
  }
  if (serviceIds.size !== context.serviceIds.length) invalid('services', '缺少配置服务状态');
  if (snapshot.rollbackAudit !== undefined) for (const [i, item] of list(snapshot.rollbackAudit, 'rollbackAudit').entries()) {
    const audit = object(item, `rollbackAudit[${i}]`);
    if (typeof audit.checkpointId !== 'string') invalid(`rollbackAudit[${i}].checkpointId`, '必须为字符串');
    number(audit.simTimeMs, `rollbackAudit[${i}].simTimeMs`); number(audit.operationEpoch, `rollbackAudit[${i}].operationEpoch`, true);
    bool(audit.allowed, `rollbackAudit[${i}].allowed`); oneOf(audit.operator, ['TRAINEE', 'SCRIPT', 'SYSTEM'], `rollbackAudit[${i}].operator`);
    if (audit.discardedOperationLog !== undefined) list(audit.discardedOperationLog, `rollbackAudit[${i}].discardedOperationLog`);
  }
  for (const field of ['branchEpoch', 'checkpointCounter'] as const) if (snapshot[field] !== undefined) number(snapshot[field], field, true);
  if (snapshot.checkpointPolicy !== undefined) {
    object(snapshot.checkpointPolicy, 'checkpointPolicy');
    number(snapshot.checkpointPolicy.checkpointLimit, 'checkpointPolicy.checkpointLimit', true);
    number(snapshot.checkpointPolicy.checkpointBytesLimit, 'checkpointPolicy.checkpointBytesLimit', true);
  }
  if (snapshot.sessionDigest !== undefined) {
    if (!/^[a-f0-9]{64}$/i.test(snapshot.sessionDigest) || (context.configDigest && snapshot.sessionDigest !== context.configDigest)) invalid('sessionDigest', '配置摘要不匹配');
  }
  if (snapshot.recordingStatus !== undefined) oneOf(snapshot.recordingStatus, ['COMPLETE', 'LEGACY_LOG_INCOMPLETE'], 'recordingStatus');
  if (snapshot.events !== undefined) {
    validateEventStream(snapshot.events, { sessionId: snapshot.eventSessionId, configDigest: snapshot.sessionDigest ?? context.configDigest });
    if (snapshot.eventSessionId === undefined) invalid('eventSessionId', '缺少事件会话标识');
    text(snapshot.eventSessionId, 'eventSessionId');
    if (snapshot.eventSequence !== (snapshot.events[snapshot.events.length - 1]?.sequence ?? 0)) invalid('eventSequence', '与事件游标不一致');
    const last = snapshot.events[snapshot.events.length - 1];
    const epoch = last?.branchEpoch ?? 0, branch = snapshot.branchEpoch ?? 0;
    if (branch < epoch || branch > epoch + 1 || (branch > epoch && !(last?.origin === 'EXTERNAL' && last.event.kind === 'ROLLBACK_SESSION' && last.result?.status === 'COMMITTED'))) invalid('branchEpoch', '与事件分支不一致');
    if (snapshot.state.safety?.enabled) {
      const events = new Set(snapshot.events.map(event => event.eventId)), safety = snapshot.state.safety;
      for (const task of safety.pendingTasks) if (!events.has(task.causeId)) invalid('state.safety.pendingTasks.causeId', '因果事件不存在');
      for (const record of [...Object.values(safety.voltageTests), ...Object.values(safety.permits)]) if (record.inputEventId !== undefined && !events.has(record.inputEventId)) invalid('state.safety.inputEventId', '证据因果事件不存在');
      for (const incident of safety.incidents) if (!events.has(incident.inputEventId)) invalid('state.safety.incidents.inputEventId', '危险因果事件不存在');
    }
  }
  if (snapshot.taskCauses !== undefined) {
    const causes = object(snapshot.taskCauses, 'taskCauses');
    const ids = new Set((snapshot.events ?? []).map(e => e.eventId));
    for (const field of ['scenario', 'recharge', 'services']) {
      for (const [task, id] of Object.entries(object(causes[field], `taskCauses.${field}`))) {
        text(id, `taskCauses.${field}.${task}`);
        if (snapshot.events && !ids.has(id as string)) invalid(`taskCauses.${field}.${task}`, '因果事件引用不存在');
      }
    }
    if (causes.course !== undefined && (typeof causes.course !== 'string' || (snapshot.events && !ids.has(causes.course)))) invalid('taskCauses.course', '因果事件引用不存在');
    if (causes.generator !== undefined && (typeof causes.generator !== 'string' || (snapshot.events && !ids.has(causes.generator)))) invalid('taskCauses.generator', '因果事件引用不存在');
  }
  if (snapshot.recordingSeed !== undefined) {
    const seed = object(snapshot.recordingSeed, 'recordingSeed');
    if (['events', 'recordingSeed', 'recordedCheckpoints', 'recordedSummary', 'operationLog', 'rollbackAudit'].some(key => seed[key] !== undefined)) invalid('recordingSeed', '不能递归嵌套历史');
    snapshot.recordingSeed = validateSessionSnapshot(seed, context);
  }
  if (snapshot.recordedCheckpoints !== undefined) {
    const checkpoints = list(snapshot.recordedCheckpoints, 'recordedCheckpoints');
    if (checkpoints.length > 32) invalid('recordedCheckpoints', '关键点上限为 32');
    let previous = -1;
    for (const [i, item] of checkpoints.entries()) {
      const checkpoint = object(item, `recordedCheckpoints[${i}]`);
      const sequence = number(checkpoint.afterSequence, `recordedCheckpoints[${i}].afterSequence`, true);
      if (sequence <= previous || sequence > (snapshot.eventSequence ?? 0)) invalid(`recordedCheckpoints[${i}].afterSequence`, '断序或超出游标');
      object(checkpoint.summary, `recordedCheckpoints[${i}].summary`); previous = sequence;
    }
  }
  if (snapshot.recordedSummary !== undefined) object(snapshot.recordedSummary, 'recordedSummary');
  // 灯检为按住期间的瞬时输出；插柄/储能等机构阶段由 validateCabinets 校验并原样保留。
  for (const cabinet of Object.values(snapshot.state.cabinets ?? {})) cabinet.indicatorTest = false;
  return snapshot;
}
