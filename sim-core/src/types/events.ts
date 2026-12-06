import {validateCaseConclusion} from '../config/caseValidation';
/** Versioned session events. Recorded operator fields never confer runtime authority. */
import type { Action, OperatorType } from './index';
import { SAFETY_ACTION_TYPES, validateSafetyActionShape } from './safetyActions';

export const EVENT_PROTOCOL_VERSION = 1 as const;
export type ResultStatus = 'COMMITTED' | 'REJECTED' | 'DUPLICATE' | 'NO_CHANGE' | 'CANCELLED' | 'ERROR';
export interface EventResult { status: ResultStatus; reasonCode?: string }
export type SessionInput =
  | {kind:'TEACHING_SETTING';modelId:string;settingId:string;commandId?:string}
  | {kind:'TEACHING_OBSERVE';pointId:string;commandId?:string}
  | {kind:'CASE_DIAGNOSTIC';operation:'READ';reportId:string;commandId?:string}
  | {kind:'CASE_DIAGNOSTIC';operation:'SUBMIT';conclusion:import('./DiagnosticCases').CaseConclusion;commandId?:string}
  | { kind: 'DIAGNOSTIC'; commandId?: string; operation: 'OBSERVE'; request: import('./Diagnostics').ObservationRequest }
  | { kind: 'DIAGNOSTIC'; commandId?: string; operation: 'SUBMIT'; submission: import('./Diagnostics').DiagnosisSubmission }
  | { kind: 'DIAGNOSTIC'; commandId?: string; operation: 'MAINTAIN'; request: import('./Diagnostics').MaintenanceRequest }
  | { kind: 'DIAGNOSTIC'; commandId?: string; operation: 'VERIFY'; targetId: string; evidenceIds: string[]; endpoint: import('./Diagnostics').VerificationResult['endpoint'] }
  | { kind: 'COMMAND'; action: Action }
  | { kind: 'SUBMIT_CHECK'; checkId: string }
  | { kind: 'FAULT_INJECT'; deviceId: string; faultKind: 'protection' | 'controlPower' | 'chargeMotor' }
  | { kind: 'FAULT_CHECK'; deviceId: string; checkId: string }
  | { kind: 'FAULT_CLEAR'; deviceId: string }
  | { kind: 'NOTIFY'; notificationId: string }
  | { kind: 'START_GENERATOR'; delayMs?: number }
  | { kind: 'PROTECTION_SIGNAL'; deviceId: string; commandId?: string }
  | { kind: 'SESSION_CONTROL'; control: 'START' | 'PAUSE' | 'RESUME' | 'STOP' }
  | { kind: 'SESSION_CONTROL'; control: 'SET_SPEED'; speed: number }
  | { kind: 'SERVICE_CONFIRM'; serviceId: string }
  | { kind: 'SERVICE_RESTART'; serviceId: string }
  | { kind: 'COURSE_CONTROL'; control: 'PLAY' | 'PAUSE' | 'ADVANCE' }
  | { kind: 'COURSE_CONTROL'; control: 'SET_DELAY'; delayMs: number }
  | { kind: 'ADVANCE_TIME'; durationMs: number }
  | { kind: 'TAKE_CHECKPOINT' }
  | { kind: 'ROLLBACK_SESSION'; checkpointId?: string }
  | { kind: 'RESTORE_BOUNDARY'; paused: boolean; speed: number };
export type DerivedEvent =
  | { kind: 'SAFETY_TASK_COMPLETED'; taskId: string }
  | { kind: 'SAFETY_INCIDENT'; incidentId: string; regionId: string }
  | { kind: 'SAFETY_EVIDENCE_EXPIRED'; referenceIds: string[] }
  | { kind: 'COURSE_INPUT'; input: SessionInput }
  | { kind: 'GENERATOR_READY' }
  | { kind: 'GENERATOR_PHASE_CHANGED'; phase: import('./index').GeneratorPhase; failureReason?: string }
  | { kind: 'RECHARGE_COMPLETED'; deviceId: string }
  | { kind: 'SERVICE_RECOVERED'; serviceId: string }
  | { kind: 'SCENARIO_EVENT'; scenarioEventId: string };
interface EnvelopeMetadata {
  protocolVersion: typeof EVENT_PROTOCOL_VERSION;
  sessionId: string;
  eventId: string;
  sequence: number;
  /** 成功回滚后递增；同分支内仿真时间不能倒退。 */
  branchEpoch?: number;
  simTimeMs: number;
  configVersion: string;
  /** SHA-256 of the effective configuration, not just a human version label. */
  configDigest: string;
  operator: OperatorType;
  commandId?: string;
  result?: EventResult;
}
export type EventEnvelope<T extends SessionInput | DerivedEvent = SessionInput | DerivedEvent> = EnvelopeMetadata &
  ({ origin: 'EXTERNAL'; causeId?: string; event: Extract<T, SessionInput> }
    | { origin: 'DERIVED'; causeId: string; event: Extract<T, DerivedEvent> });
export type SessionEvent = EventEnvelope;
export interface EventValidationContext {
  mode?: 'demo' | 'practice' | 'exam';
  /** 调用边界提供的身份标签，记录内容不能覆盖；这里不实现外部身份认证。 */
  operator?: OperatorType;
  sessionId?: string;
  configDigest?: string;
}

type Obj = Record<string, unknown>;
const statuses: readonly ResultStatus[] = ['COMMITTED', 'REJECTED', 'DUPLICATE', 'NO_CHANGE', 'CANCELLED', 'ERROR'];
const cabinetOperations = new Set(['DOOR_OPEN', 'DOOR_CLOSE', 'KEY_SELECT', 'KEY_ALIGN', 'KEY_RELEASE', 'KEY_CANCEL', 'LOCK_PREPARE', 'CANCEL', 'CHARGE_PULL', 'CHARGE_RETURN', 'CHARGE_CANCEL', 'RACK_INSERT', 'RACK_READY', 'RACK_PULL', 'RACK_RELEASE', 'RACK_TURN', 'RACK_CONFIRM', 'RACK_ABORT', 'RACK_REMOVE', 'RACK_STOWED', 'METER_NEXT', 'METER_PREV', 'METER_POWER', 'METER_BATTERY', 'INDICATOR_TEST']);
const breakerTypes = new Set(['BREAKER_OPEN','BREAKER_CLOSE','BREAKER_RACK_IN','BREAKER_RACK_OUT','BREAKER_CHARGE','BREAKER_TRIP','BREAKER_RESET','RACK_IN','RACK_OUT','CLOSE','OPEN','RESET_TRIP','CHARGE','RESET_PROTECTION']);
function fail(path: string): never { throw new Error(`非法会话事件: ${path}`); }
function obj(value: unknown, path: string): Obj {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(path);
  return value as Obj;
}
function text(value: unknown, path: string): void { if (typeof value !== 'string' || !value.trim()) fail(path); }
function number(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) fail(path);
  return value;
}
function oneOf(value: unknown, choices: readonly unknown[], path: string): void { if (!choices.includes(value)) fail(path); }
function jsonTree(value: unknown, seen = new Set<object>()): void {
  if (typeof value === 'number' && !Number.isFinite(value)) fail('非有限数值');
  if (['undefined', 'function', 'symbol', 'bigint'].includes(typeof value)) fail('非JSON数据');
  if (value && typeof value === 'object') {
    if (seen.has(value)) fail('循环引用');
    if (!Array.isArray(value) && Object.getPrototypeOf(value) !== null && Object.getPrototypeOf(Object.getPrototypeOf(value)) !== null) fail('非JSON对象');
    seen.add(value);
    for (const child of Object.values(value)) jsonTree(child, seen);
    seen.delete(value);
  }
}
function validateCommand(value: unknown, origin: unknown, operator: unknown, mode?: string): void {
  const a = obj(value, 'action'); text(a.type, 'action.type');
  if (a.commandId !== undefined) text(a.commandId, 'action.commandId');
  if (a.source !== undefined) oneOf(a.source, ['MANUAL', 'REMOTE', 'PROTECTION'], 'action.source');
  if (a.timestamp !== undefined) number(a.timestamp, 'action.timestamp');
  if (origin === 'EXTERNAL' && (a.type === 'ATS_INTERNAL_COMMIT' || a.source === 'PROTECTION')) fail('外部输入伪造派生动作');
  if (mode === 'exam' && operator !== 'SYSTEM' && ['SOURCE_CHANGE', 'BREAKER_TRIP'].includes(String(a.type))) fail('考核命令权限');
  if ((SAFETY_ACTION_TYPES as readonly unknown[]).includes(a.type)) validateSafetyActionShape(a);
  else if (a.type === 'CABINET_CONTROL') {
    text(a.deviceId, 'action.deviceId'); const p = obj(a.payload, 'action.payload');
    if (!cabinetOperations.has(String(p.operation))) fail('action.payload.operation');
    if (p.amount !== undefined) number(p.amount, 'action.payload.amount');
    if (p.direction !== undefined) oneOf(p.direction, ['CW', 'CCW'], 'action.payload.direction');
    if (p.keyId !== undefined) text(p.keyId, 'action.payload.keyId');
    if (p.operation === 'KEY_SELECT') text(p.keyId, 'action.payload.keyId');
    if (['CHARGE_PULL', 'RACK_PULL', 'RACK_TURN'].includes(String(p.operation))) number(p.amount, 'action.payload.amount');
    if (p.operation === 'RACK_TURN') { if (p.amount === 0) fail('action.payload.amount'); oneOf(p.direction, ['CW', 'CCW'], 'action.payload.direction'); }
    if (['METER_POWER', 'INDICATOR_TEST'].includes(String(p.operation)) && typeof p.value !== 'boolean') fail('action.payload.value');
    if (p.operation === 'METER_BATTERY') oneOf(p.value, ['OK', 'LOW', 'ABSENT'], 'action.payload.value');
    if (mode === 'exam' && operator !== 'SYSTEM' && ['METER_POWER', 'METER_BATTERY'].includes(String(p.operation))) fail('考核命令权限');
  } else if (breakerTypes.has(String(a.type))) {
    // OPEN/CLOSE legacy switch aliases are accepted only with an explicit target.
    if ((a.type === 'OPEN' || a.type === 'CLOSE') && a.switchId !== undefined) text(a.switchId, 'action.switchId');
    else text(a.breakerId, 'action.breakerId');
  } else if(a.type==='RESTORE_DISPLAY_SUPPLY'){text(a.deviceId,'action.deviceId');if(Object.keys(a).some(key=>!['type','deviceId','commandId','timestamp','source'].includes(key)))fail('action.extra');
  } else if(a.type==='SET_CONTROL_MODE'){text(a.deviceId,'action.deviceId');oneOf(a.mode,['LOCAL','REMOTE'],'action.mode');if(Object.keys(a).some(key=>!['type','deviceId','mode','commandId','timestamp','source'].includes(key)))fail('action.extra');
  } else if (['SWITCH_OPEN','SWITCH_CLOSE'].includes(String(a.type))) text(a.switchId, 'action.switchId');
  else if (['LOTO_ATTACH','LOTO_REMOVE'].includes(String(a.type))) {
    text(a.breakerId, 'action.breakerId');
    if (a.payload !== undefined) { const p = obj(a.payload, 'action.payload'); for (const k of ['workId','role','reason']) if (p[k] !== undefined && typeof p[k] !== 'string') fail(`action.payload.${k}`); }
  } else if (['KEY_INSERT','KEY_REMOVE'].includes(String(a.type))) { text(a.deviceId, 'action.deviceId'); text(a.keyId, 'action.keyId'); }
  else if (['ATS_SET_SOURCE','ATS_CLOSE_OUTPUT','ATS_OPEN_OUTPUT','ATS_SET_MODE','ATS_INTERNAL_COMMIT'].includes(String(a.type))) {
    text(a.atsId, 'action.atsId');
    if (a.type === 'ATS_SET_SOURCE') oneOf(a.requestedSource, ['NONE','NORMAL','EMERGENCY'], 'action.requestedSource');
    if (a.type === 'ATS_SET_MODE') oneOf(a.mode, ['AUTO','MANUAL'], 'action.mode');
  } else if (a.type === 'SOURCE_CHANGE') {
    const p = obj(a.payload, 'action.payload');
    if (!Object.keys(p).length) fail('action.payload');
    for (const [key, value] of Object.entries(p)) if (key !== 'gen' && typeof value !== 'boolean') fail(`action.payload.${key}`);
    if (p.gen !== undefined) { const g = obj(p.gen, 'action.payload.gen'); if (typeof g.running !== 'boolean' || typeof g.ready !== 'boolean') fail('action.payload.gen'); }
  } else fail('action.type');
}

/** Structural validation plus caller/mode policy. Device rules still run in the command pipeline. */
export function validateEventEnvelope(value: unknown, context: EventValidationContext = {}): asserts value is SessionEvent {
  jsonTree(value);
  const e = obj(value, 'envelope');
  if (e.protocolVersion !== EVENT_PROTOCOL_VERSION) fail('protocolVersion');
  for (const key of ['sessionId','eventId','configVersion']) text(e[key], key);
  if (typeof e.configDigest !== 'string' || !/^[a-f0-9]{64}$/i.test(e.configDigest)) fail('configDigest');
  if (!Number.isSafeInteger(e.sequence) || number(e.sequence, 'sequence') < 1) fail('sequence');
  number(e.simTimeMs, 'simTimeMs');
  if (e.branchEpoch !== undefined && (!Number.isSafeInteger(e.branchEpoch) || number(e.branchEpoch, 'branchEpoch') < 0)) fail('branchEpoch');
  oneOf(e.operator, ['TRAINEE','SCRIPT','SYSTEM'], 'operator');
  oneOf(e.origin, ['EXTERNAL','DERIVED'], 'origin');
  if (context.operator !== undefined && e.operator !== context.operator) fail('操作者与调用身份不符');
  if (context.sessionId !== undefined && e.sessionId !== context.sessionId) fail('sessionId不兼容');
  if (context.configDigest !== undefined && e.configDigest !== context.configDigest) fail('configDigest不兼容');
  if (e.commandId !== undefined) text(e.commandId, 'commandId');
  if (e.causeId !== undefined) text(e.causeId, 'causeId');
  if (e.result !== undefined) { const r = obj(e.result, 'result'); oneOf(r.status, statuses, 'result.status'); if (r.reasonCode !== undefined) text(r.reasonCode, 'result.reasonCode'); }
  const input = obj(e.event, 'event');
  if (e.origin === 'DERIVED') {
    if (e.operator !== 'SYSTEM') fail('派生事件操作者');
    text(e.causeId, 'causeId');
    switch (input.kind) {
      case 'SAFETY_TASK_COMPLETED': text(input.taskId, 'taskId'); return;
      case 'SAFETY_INCIDENT': text(input.incidentId, 'incidentId'); text(input.regionId, 'regionId'); return;
      case 'SAFETY_EVIDENCE_EXPIRED': if (!Array.isArray(input.referenceIds) || !input.referenceIds.length || new Set(input.referenceIds).size !== input.referenceIds.length) fail('referenceIds'); for (const id of input.referenceIds) text(id, 'referenceId'); return;
      case 'COURSE_INPUT': {
        const nested = obj(input.input, 'course.input');
        if (!['COMMAND','SUBMIT_CHECK','NOTIFY','START_GENERATOR','SERVICE_CONFIRM','SERVICE_RESTART','DIAGNOSTIC','CASE_DIAGNOSTIC','TEACHING_OBSERVE','TEACHING_SETTING','ADVANCE_TIME'].includes(String(nested.kind))) fail('课程派生输入类型');
        validateEventEnvelope({ protocolVersion: EVENT_PROTOCOL_VERSION, sessionId: e.sessionId, eventId: e.eventId,
          sequence: e.sequence, simTimeMs: e.simTimeMs, configVersion: e.configVersion, configDigest: e.configDigest,
          operator: 'SCRIPT', origin: 'EXTERNAL', event: nested }, { mode: context.mode });
        return;
      }
      case 'GENERATOR_READY': return;
      case 'GENERATOR_PHASE_CHANGED': oneOf(input.phase, ['STOPPED','STARTING','RUNNING_NOT_READY','READY','FAILED'], 'phase'); if (input.failureReason !== undefined) text(input.failureReason, 'failureReason'); return;
      case 'RECHARGE_COMPLETED': text(input.deviceId, 'deviceId'); return;
      case 'SERVICE_RECOVERED': text(input.serviceId, 'serviceId'); return;
      case 'SCENARIO_EVENT': text(input.scenarioEventId, 'scenarioEventId'); return;
      default: fail('派生事件类型');
    }
  }
  if (context.mode === 'exam' && e.operator !== 'SYSTEM' && ['FAULT_INJECT','FAULT_CLEAR'].includes(String(input.kind))) fail('考核输入权限');
  switch (input.kind) {
    case 'COMMAND': {
      validateCommand(input.action, e.origin, e.operator, context.mode);
      const action = obj(input.action, 'action');
      if (e.commandId !== undefined && action.commandId !== e.commandId) fail('commandId关联不符');
      break;
    }
    case 'TEACHING_SETTING': {text(input.modelId,'teaching.modelId');text(input.settingId,'teaching.settingId');if(input.commandId!==undefined)text(input.commandId,'teaching.commandId');if(Object.keys(input).some(k=>!['kind','modelId','settingId','commandId'].includes(k)))fail('teaching.extra');break;}
    case 'TEACHING_OBSERVE': {text(input.pointId,'teaching.pointId');if(input.commandId!==undefined)text(input.commandId,'teaching.commandId');if(Object.keys(input).some(k=>!['kind','pointId','commandId'].includes(k)))fail('teaching.extra');break;}
    case 'CASE_DIAGNOSTIC': {
      oneOf(input.operation,['READ','SUBMIT'],'case.operation');
      const keys=input.operation==='READ'?['kind','operation','reportId','commandId']:['kind','operation','conclusion','commandId'];
      if(Object.keys(input).some(k=>!keys.includes(k)))fail('case.extra');
      if(input.commandId!==undefined)text(input.commandId,'case.commandId');
      if(input.operation==='READ')text(input.reportId,'case.reportId');else validateCaseConclusion(input.conclusion);
      break;
    }
    case 'DIAGNOSTIC': {
      oneOf(input.operation, ['OBSERVE','SUBMIT','MAINTAIN','VERIFY'], 'diagnostic.operation');
      const exact = (v: Obj, keys: string[], path: string) => { if (Object.keys(v).some(k => !keys.includes(k))) fail(path); };
      exact(input, input.operation === 'SUBMIT' ? ['kind','operation','submission','commandId'] : input.operation === 'VERIFY' ? ['kind','operation','targetId','evidenceIds','endpoint','commandId'] : ['kind','operation','request','commandId'], 'diagnostic.extra');
      if (input.commandId !== undefined) { text(input.commandId,'diagnostic.commandId'); if(e.commandId !== undefined && e.commandId !== input.commandId) fail('diagnostic.commandId mismatch'); }
      const strings = (v: unknown, path: string) => { if (!Array.isArray(v) || new Set(v).size !== v.length) fail(path); for (const x of v as unknown[]) text(x,path); };
      if (input.operation === 'OBSERVE') {
        const r=obj(input.request,'diagnostic.request'); exact(r,['targetId','pointId','checkItem','toolId'],'diagnostic.request.extra'); for(const k of ['targetId','pointId','checkItem']) text(r[k],k);
        if(r.toolId!==undefined) text(r.toolId,'toolId'); if('faultId' in r) fail('hiddenFaultId');
      } else if (input.operation === 'SUBMIT') {
        const r=obj(input.submission,'diagnostic.submission'); exact(r,['targetId','causeCategory','conclusion','evidenceIds','counterEvidenceIds','missingInformation','recommendation','scope'],'diagnostic.submission.extra'); for(const k of ['targetId','causeCategory','scope']) text(r[k],k);
        oneOf(r.conclusion,['DEVICE_FAULT','NORMAL_INTERLOCK','TRANSIENT_CLEARED','INSUFFICIENT_EVIDENCE','HANDOFF'],'conclusion');
        for(const k of ['evidenceIds','counterEvidenceIds','missingInformation']) strings(r[k],k);
        if(typeof r.recommendation!=='string') fail('recommendation');
      } else if (input.operation === 'MAINTAIN') {
        const r=obj(input.request,'diagnostic.maintenance'); exact(r,['actionId','targetId','componentId','diagnosisId','evidenceIds'],'diagnostic.maintenance.extra'); for(const k of ['targetId','actionId','componentId','diagnosisId']) text(r[k],k); strings(r.evidenceIds,'evidenceIds');
      } else { text(input.targetId,'targetId'); strings(input.evidenceIds,'evidenceIds'); oneOf(input.endpoint,['DEVICE_READY','SERVICE_RESTORED','SAFE_HANDOFF','SAFE_STOP','NORMAL_OBSERVED'],'endpoint'); }
      break;
    }
    case 'SUBMIT_CHECK': text(input.checkId, 'checkId'); break;
    case 'FAULT_INJECT': text(input.deviceId, 'deviceId'); oneOf(input.faultKind, ['protection','controlPower','chargeMotor'], 'faultKind'); break;
    case 'FAULT_CHECK': text(input.deviceId, 'deviceId'); text(input.checkId, 'checkId'); break;
    case 'FAULT_CLEAR': text(input.deviceId, 'deviceId'); break;
    case 'NOTIFY': text(input.notificationId, 'notificationId'); break;
    case 'START_GENERATOR': if (input.delayMs !== undefined) number(input.delayMs, 'delayMs'); break;
    case 'PROTECTION_SIGNAL': text(input.deviceId, 'deviceId'); if (input.commandId !== undefined) text(input.commandId, 'commandId'); if (e.commandId !== input.commandId) fail('commandId关联不符'); if (e.operator !== 'SYSTEM') fail('保护信号操作者'); break;
    case 'SESSION_CONTROL': oneOf(input.control, ['START','PAUSE','RESUME','STOP','SET_SPEED'], 'control'); if (input.control === 'SET_SPEED' && number(input.speed, 'speed') <= 0) fail('speed'); break;
    case 'SERVICE_CONFIRM': case 'SERVICE_RESTART': text(input.serviceId, 'serviceId'); break;
    case 'COURSE_CONTROL': oneOf(input.control, ['PLAY','PAUSE','ADVANCE','SET_DELAY'], 'control'); if (input.control === 'SET_DELAY') number(input.delayMs, 'delayMs'); break;
    case 'ADVANCE_TIME': number(input.durationMs, 'durationMs'); break;
    case 'TAKE_CHECKPOINT': break;
    case 'ROLLBACK_SESSION': if (input.checkpointId !== undefined) text(input.checkpointId, 'checkpointId'); break;
    case 'RESTORE_BOUNDARY': if (e.operator !== 'SYSTEM') fail('恢复边界操作者'); if (typeof input.paused !== 'boolean') fail('paused'); if (number(input.speed, 'speed') < 0.1) fail('speed'); break;
    default: fail('event.kind');
  }
}

/** Strict import: do not silently sort or discard duplicates, which could change causality. */
export function validateEventStream(value: unknown, context: EventValidationContext = {}): asserts value is SessionEvent[] {
  if (!Array.isArray(value)) fail('events');
  const ids = new Set<string>(); let previous = 0; let time = 0; let epoch = 0; let prior: SessionEvent | undefined;
  let sessionId = context.sessionId; let digest = context.configDigest; let configVersion: string | undefined;
  for (const item of value) {
    validateEventEnvelope(item, { ...context, sessionId, configDigest: digest });
    sessionId ??= item.sessionId; digest ??= item.configDigest; configVersion ??= item.configVersion;
    if (item.configVersion !== configVersion) fail('流配置版本不一致');
    const branch = item.branchEpoch ?? 0;
    if (item.sequence !== previous + 1 || ids.has(item.eventId) || branch < epoch || branch > epoch + 1 || (branch === epoch && item.simTimeMs < time)) fail('事件重复/乱序');
    if (branch > epoch && !(prior?.origin === 'EXTERNAL' && prior.event.kind === 'ROLLBACK_SESSION' && prior.result?.status === 'COMMITTED')) fail('分支epoch缺少成功回滚因果');
    if (item.origin === 'DERIVED' && !ids.has(item.causeId)) fail('派生事件缺少前序因果');
    ids.add(item.eventId); previous = item.sequence; time = item.simTimeMs; epoch = branch; prior = item;
  }
}

/** Derived effects are re-generated by the kernel and must never be fed a second time. */
export function replayInputs(events: SessionEvent[]): Array<EventEnvelope<SessionInput>> {
  validateEventStream(events);
  return events.filter((event): event is EventEnvelope<SessionInput> => event.origin === 'EXTERNAL');
}
export function legacyReplayCapability(): { replayable: false; reasonCode: 'LEGACY_LOG_INCOMPLETE' } {
  return { replayable: false, reasonCode: 'LEGACY_LOG_INCOMPLETE' };
}
