import type { DiagnosticConfig } from '../config/diagnosticValidation';
import type { MeasurementPointDefinition } from '../types/Diagnostics';
import type { GlobalState } from '../types';
import type { DiagnosticContext, DiagnosisSubmission, MaintenanceContext, MaintenanceDefinition, MaintenanceRequest, ObservationRequest, ObservationSample, VerificationResult } from '../types/Diagnostics';
import { validateDiagnosticSnapshot } from './diagnosticSessionCodec';
import { MeasurementEngine } from './MeasurementEngine';
import { DiagnosticEngine } from './DiagnosticEngine';
import { MaintenanceEngine } from './MaintenanceEngine';
import type { ServiceStatus } from './ServiceEngine';
import type { FaultEngine } from './FaultEngine';
export interface DeviceDiagnosticAdapter {
  getState(): GlobalState;
  isTeachingObservationNormal?(targetId:string,actorId:string):boolean;
  isTeachingDispositionReady?(targetId:string,actorId:string):boolean;
  getSafetyObservation?(point: MeasurementPointDefinition, request: ObservationRequest): ObservationSample | undefined;
  getSafetyDiagnosticFingerprint?(point: MeasurementPointDefinition, actorId: string): unknown;
  getExternalObservation?(pointId:string,targetId:string): ObservationSample|undefined;
  getExternalDiagnosticFingerprint?(point: MeasurementPointDefinition, state:GlobalState): unknown;
  getContext(): DiagnosticContext;
  getServiceStatus?(targetId: string): ServiceStatus | undefined;
  getControlPower?(deviceId: string): boolean | undefined;
  /** Authoritative read-only close-command readiness, evaluated as the record author. */
  isOperatingConditionReady?(targetId: string, actorId: string): boolean;
  getMaintenanceConditionsForActor?(deviceId: string, actorId: string): { role: string; conditions: Record<string, boolean> };
  getMaintenanceConditions(deviceId: string): { role: string; conditions: Record<string, boolean> };
  /** Must synchronously clear this one cause and refresh existing authoritative fault effects. */
  clearFault?(faultId: string): void;
  prepareExternalIndicatorRepair?(definition:MaintenanceDefinition,actorId:string):(()=>boolean)|undefined;
}
export interface DeviceDiagnosticSnapshot {
  schemaVersion: 1;
  measurements: ReturnType<MeasurementEngine['exportState']>;
  diagnostic: ReturnType<DiagnosticEngine['exportState']>;
  deviceFacts: Record<string, { fingerprint: string; revision: number }>;
  verifications?: Record<string, { evidenceIds: string[]; verifiedAt: number; endpoint: VerificationResult['endpoint'] }>;
  maintenance: Record<string, { simTime: number; observationSequence: number; kind: string; modelId?: string; settingId?: string; diagnosisId?: string; fingerprint?: string; actorId?: string; sessionId?: string; epoch?: number; configDigest?: string }>;
}
export class DeviceDiagnosticRuntime {
  readonly measurement: MeasurementEngine;
  readonly diagnostic: DiagnosticEngine;
  private readonly maintenance: MaintenanceEngine;
  private restoreGeneration = 0;
  private deviceFacts: DeviceDiagnosticSnapshot['deviceFacts'] = {};
  private verifications: NonNullable<DeviceDiagnosticSnapshot['verifications']> = {};
  private maintenanceRecords: DeviceDiagnosticSnapshot['maintenance'] = {};
  private points: MeasurementPointDefinition[] = [];
  private definitions: MaintenanceDefinition[] = [];
  constructor(private readonly faults: FaultEngine, private readonly adapter: DeviceDiagnosticAdapter, config?: DiagnosticConfig) {
    if (config) {
      config = structuredClone(config);
      this.points = config.measurement.points;
      for (const point of this.points) if (point.field === 'service-status' && !point.dependencyKeys.includes(`service:${point.targetId}`)) point.dependencyKeys.push(`service:${point.targetId}`);
      for (const point of this.points) if (point.field === 'voltage-tool-condition' || point.field === 'voltage-test-status') { const key = `safety-diagnostic:${point.id}`; if (!point.dependencyKeys.includes(key)) point.dependencyKeys.push(key); }
      this.definitions = config.catalog.maintenanceDefinitions;
      this.measurement = new MeasurementEngine(this.points, request => this.read(request));
      this.diagnostic = new DiagnosticEngine(config.catalog.diagnosisRules);
      this.maintenance = new MaintenanceEngine(this.definitions, this.diagnostic);
      return;
    }
    // Compatibility fixture for standalone engine tests; assembled runtimes supply config.
    const deviceIds = Object.keys(adapter.getState().breakers);
    const checks = ['control-power', 'charge-motor', 'protection', 'position', 'spring-energy', 'trip-state'];
    this.points = deviceIds.flatMap(targetId => checks.map(check => ({ id: `${targetId}:${check}`, targetId, checkItems: [check], unit: null, sourceId: 'existing-runtime-discrete-state', capability: 'SUPPORTED' as const, dependencyKeys: [`device:${targetId}`], field: ({ position: 'pos', 'spring-energy': 'spring_energy', 'trip-state': 'trip_state' } as Record<string, string>)[check] ?? check }))) as MeasurementPointDefinition[];
    this.measurement = new MeasurementEngine(this.points, request => this.read(request));
    this.diagnostic = new DiagnosticEngine(deviceIds.flatMap(targetId => [
      ...(['controlPower', 'chargeMotor'] as const).map(causeCategory => ({ id: `${targetId}:${causeCategory}`, targetId, causeCategory, conclusion: 'DEVICE_FAULT' as const, alternatives: [[{ pointId: `${targetId}:${causeCategory === 'controlPower' ? 'control-power' : 'charge-motor'}`, value: 'UNAVAILABLE' }]] })),
      { id: `${targetId}:protection`, targetId, causeCategory: 'protection', conclusion: 'HANDOFF' as const, alternatives: [[{ pointId: `${targetId}:protection`, value: 'PERSISTENT_CONDITION' }]] },
      { id: `${targetId}:normal-interlock`, targetId, causeCategory: 'normalInterlock', conclusion: 'NORMAL_INTERLOCK' as const, alternatives: [[{ pointId: `${targetId}:spring-energy`, value: 'DISCHARGED' }, { pointId: `${targetId}:control-power`, value: 'AVAILABLE' }, { pointId: `${targetId}:protection`, value: 'NORMAL' }], [{ pointId: `${targetId}:trip-state`, value: 'TRIPPED' }, { pointId: `${targetId}:control-power`, value: 'AVAILABLE' }, { pointId: `${targetId}:protection`, value: 'NORMAL' }]] }
    ]));
    const definitions: MaintenanceDefinition[] = deviceIds.flatMap(targetId => [
      ...(['controlPower', 'chargeMotor'] as const).map(componentId => ({ id: `repair-${componentId}`, targetId, componentId, kind: 'REPAIR' as const, roles: ['LEARNER', 'INSTRUCTOR'], requiredConditions: ['permit', 'isolated', 'access'], faultKinds: [componentId], requiredPointIds: [`${targetId}:${componentId === 'controlPower' ? 'control-power' : 'charge-motor'}`] })),
      { id: 'handoff-protection', targetId, componentId: 'protection', kind: 'HANDOFF' as const, roles: ['LEARNER', 'INSTRUCTOR'], requiredConditions: ['isolated', 'permit'], faultKinds: [], requiredPointIds: [`${targetId}:protection`] }
    ]);
    this.definitions = definitions;
    this.maintenance = new MaintenanceEngine(definitions, this.diagnostic);
  }
  private read(request: ObservationRequest): ObservationSample {
    const state = this.adapter.getState(), breaker = state.breakers[request.targetId];
    let value: string | boolean | null = null;
    const point = this.points.find(item => item.id === request.pointId && item.targetId === request.targetId);
    if (point?.field === 'voltage-tool-condition' || point?.field === 'voltage-test-status') return this.adapter.getSafetyObservation?.(point, request) ?? { value: null, quality: 'UNKNOWN', unit: point.unit, sourceId: point.sourceId, message: '安全验电投影不可用' };
    if(point?.field==='teaching-model' || point?.field==='basic-state') {
      const sample=this.adapter.getExternalObservation?.(point.id,request.targetId);
      return sample ? {value:sample.value,unit:sample.unit,quality:sample.quality,sourceId:sample.sourceId,message:sample.message} : {value:null,quality:'UNKNOWN',unit:point.unit,sourceId:point.sourceId,message:'教学模型不可用'};
    }
    if (point?.field === 'service-status') value = this.adapter.getServiceStatus?.(request.targetId) ?? null;
    if (breaker) switch (point?.field) {
      case 'control-power': { const present = this.adapter.getControlPower?.(request.targetId); value = this.faults.hasActiveTarget(request.targetId, 'controlPower') ? 'UNAVAILABLE' : present === undefined ? null : present ? 'AVAILABLE' : 'UNAVAILABLE'; break; }
      case 'charge-motor': value = this.faults.hasActiveTarget(request.targetId, 'chargeMotor') ? 'UNAVAILABLE' : null; break; // absence of an injected fault does not prove motor health
      case 'protection': value = this.faults.hasActiveTarget(request.targetId, 'deviceState') ? 'PERSISTENT_CONDITION' : breaker.protection_indication ?? null; break;
      case 'pos': value = breaker.pos; break;
      case 'contact': value = breaker.contact; break;
      case 'trip_state': value = breaker.trip_state ?? null; break;
      case 'spring_energy': value = breaker.spring_energy ?? null; break;
    }
    const allowed: Record<string, unknown[]> = { 'service-status': ['SUPPLIED','PENDING_RECOVERY','AVAILABLE','INTERRUPTED'], pos: ['DISCONNECTED','TEST','CONNECTED'], contact: ['OPEN','CLOSED'], trip_state: ['TRIPPED','NOT_TRIPPED'], spring_energy: ['CHARGED','DISCHARGED'], 'control-power': ['AVAILABLE','UNAVAILABLE'], 'charge-motor': ['UNAVAILABLE'], protection: ['NORMAL','PERSISTENT_CONDITION'] };
    if (!point?.field || !allowed[point.field]?.includes(value)) value = null;
    return { value, unit: null, quality: value === null ? 'UNKNOWN' : 'VALID', sourceId: point?.sourceId ?? 'unknown-source', message: value === null ? '现有模型不能证明此项状态。' : String(value) };
  }
  private context(actorIdOverride?: string): DiagnosticContext {
    const context = { ...this.adapter.getContext(), ...(actorIdOverride ? { actorId: actorIdOverride } : {}) }, state = this.adapter.getState();
    // Device-scoped fingerprints preserve evidence across unrelated operations without owning another device state.
    const dependencies = { ...context.dependencies };
    for (const [id, breaker] of Object.entries(state.breakers)) {
      const text = JSON.stringify([breaker, this.adapter.getControlPower?.(id), this.faults.getActiveFaultIds().filter(faultId => this.faults.getRegisteredFaults().find(def => def.id === faultId)?.targetId === id).sort()]);
      const previous = this.deviceFacts[id];
      const revision = previous ? previous.revision + (previous.fingerprint === text ? 0 : 1) : 0;
      this.deviceFacts[id] = { fingerprint: text, revision };
      dependencies[`device:${id}`] = context.dependencies[`device:${id}`] ?? revision;
    }
    for (const id of new Set(this.points.filter(point => point.field === 'service-status').map(point => point.targetId))) {
      const text = JSON.stringify([this.adapter.getServiceStatus?.(id)]), key = `service:${id}`, previous = this.deviceFacts[key];
      const revision = previous ? previous.revision + (previous.fingerprint === text ? 0 : 1) : 0;
      if (previous?.fingerprint === JSON.stringify(['AVAILABLE']) && previous.fingerprint !== text && this.maintenanceRecords[id]?.kind.startsWith('SERVICE_')) { delete this.maintenanceRecords[id]; delete this.verifications[id]; }
      this.deviceFacts[key] = { fingerprint: text, revision }; dependencies[key] = revision;
    }
    for (const point of this.points.filter(point => point.field === 'voltage-tool-condition' || point.field === 'voltage-test-status')) {
      const base = `safety-diagnostic:${point.id}`, prefix = `${base}:actor:`;
      const actors = new Set([context.actorId, ...Object.keys(this.deviceFacts).filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length))]);
      let counter = this.deviceFacts[base]?.revision ?? 0;
      for (const actorId of actors) {
        const key = `${prefix}${actorId}`, text = JSON.stringify([point, actorId, this.adapter.getSafetyDiagnosticFingerprint?.(point, actorId)]), previous = this.deviceFacts[key];
        if (!previous || previous.fingerprint !== text) this.deviceFacts[key] = { fingerprint: text, revision: ++counter };
      }
      this.deviceFacts[base] = { fingerprint: JSON.stringify(['safety-actor-counter']), revision: counter };
      dependencies[base] = this.deviceFacts[`${prefix}${context.actorId}`].revision;
    }
    const externalDependencies = new Map<string, string[]>();
    for (const point of this.points.filter(point => point.field === 'basic-state' || point.field === 'teaching-model')) {
      const key = `external:${point.id}`, text = JSON.stringify([this.adapter.getExternalDiagnosticFingerprint?.(point,state) ?? null]), previous = this.deviceFacts[key];
      const revision = previous ? previous.revision + (previous.fingerprint === text ? 0 : 1) : 0;
      this.deviceFacts[key] = { fingerprint: text, revision };
      for (const dependency of point.dependencyKeys) {
        // A model's device dependency refers to the authoritative device facts, not its own output counter.
        if(Object.prototype.hasOwnProperty.call(dependencies,dependency))continue;
        const inputs=externalDependencies.get(dependency)??[];inputs.push(JSON.stringify([point.id,text]));externalDependencies.set(dependency,inputs);
      }
    }
    for(const [dependency,inputs] of externalDependencies) {
      const key=`external-dependency:${dependency}`,text=JSON.stringify(inputs.sort()),previous=this.deviceFacts[key];
      const revision=previous?previous.revision+(previous.fingerprint===text?0:1):0;
      this.deviceFacts[key]={fingerprint:text,revision};dependencies[dependency]=revision;
    }
    // Continuity belongs to the authorizing actor, not to whoever opens the diagnostic view.
    const actors = new Set([context.actorId, ...Object.values(this.maintenanceRecords).flatMap(record => record.actorId ? [record.actorId] : [])]);
    for (const actorId of actors) for (const id of new Set([...Object.keys(state.breakers), ...this.points.map(point => point.targetId)])) {
      const trusted = this.conditionsForActor(id, actorId);
      const text = JSON.stringify([trusted.conditions.isolated === true, trusted.conditions.safeStop === true, trusted.role]), key = `permission:${id}:${actorId}`, previous = this.deviceFacts[key];
      const revision = previous ? previous.revision + (previous.fingerprint === text ? 0 : 1) : 0;
      this.deviceFacts[key] = { fingerprint: text, revision }; dependencies[key] = revision;
    }
    return { ...context, dependencies };
  }
  /** Call after authoritative device changes, including changes that restore an earlier visible state. */
  refreshFacts(): void { this.context(); }
  observe(request: ObservationRequest) { this.measurement.assertCanObserve();this.diagnostic.assertCanObserve();const observation = this.measurement.observe(request, this.context()); return { observation, evidence: this.diagnostic.recordObservation(observation, this.points.find(point=>point.id===request.pointId && point.targetId===request.targetId)?.evidenceKind ?? 'CURRENT', this.points.find(point => point.id === request.pointId && point.targetId === request.targetId)?.validityMs) }; }
  submit(submission: DiagnosisSubmission) { this.diagnostic.assertCanSubmit();return this.diagnostic.submit(submission, this.context()); }
  maintain(request: MaintenanceRequest) {
    const context = this.context();
    const trusted = this.adapter.getMaintenanceConditions(request.targetId);
    const activeFaults: MaintenanceContext['activeFaults'] = this.faults.getRegisteredFaults().filter(def => this.faults.isActive(def.id)).map(def => ({ id: def.id, targetId: def.targetId, componentId: def.target === 'deviceState' ? 'protection' : def.target, kind: def.target }));
    const definition = this.definitions.find(item => item.id === request.actionId && item.targetId === request.targetId && item.componentId === request.componentId);
    // Handoff is recorded by this command, never by an adapter's asserted completion flag.
    const conditions = { ...trusted.conditions };
    if (definition?.kind === 'HANDOFF') {
      if (!conditions.permit || !conditions.isolated) return { ok: false, reason: 'MAINTENANCE_CONDITION_REQUIRED', request, clearFaultIds: [], simTime: context.simTime };
      conditions.handoffRecorded = true;
    }
    if (definition?.kind === 'STOP_AND_HANDOFF' && (!conditions.permit || !conditions.safeStop)) return { ok: false, reason: 'MAINTENANCE_CONDITION_REQUIRED', request, clearFaultIds: [], simTime: context.simTime };
    if(definition?.kind==='REPAIR_INDICATOR'&&(trusted.role!=='LEARNER'||!conditions.permit||!conditions.safeStop))return {ok:false,reason:'SAFE_STOP_AND_INDICATOR_PERMIT_REQUIRED',request,clearFaultIds:[],simTime:context.simTime};
    const plan = this.maintenance.plan(request, { ...context, ...trusted, conditions, activeFaults });
    const diagnosis = this.diagnostic.getDiagnosis(request.diagnosisId);
    if (plan.ok && diagnosis?.submission.causeCategory !== request.componentId) return { ...plan, ok: false, reason: 'DIAGNOSIS_COMPONENT_MISMATCH', clearFaultIds: [] };
    if (plan.ok) {
      const definition = this.definitions.find(item => item.id === request.actionId && item.targetId === request.targetId && item.componentId === request.componentId)!;
      if(definition.kind==='REPAIR_INDICATOR'){const commit=this.adapter.prepareExternalIndicatorRepair?.(definition,context.actorId);if(plan.clearFaultIds.length||!commit||!commit())return {...plan,ok:false,reason:'EXTERNAL_INDICATOR_COMMIT_REJECTED',clearFaultIds:[]};}
      if (definition.kind === 'REPAIR' && !plan.clearFaultIds.length) return { ...plan, ok: false, reason: 'NO_MATCHING_REPAIRABLE_CAUSE', clearFaultIds: [] };
      if (plan.clearFaultIds.length && !this.adapter.clearFault) return { ...plan, ok: false, reason: 'MAINTENANCE_COMMIT_ADAPTER_REQUIRED', clearFaultIds: [] };
      for (const id of plan.clearFaultIds) this.adapter.clearFault!(id);
      this.maintenanceRecords[request.targetId] = { simTime: context.simTime, observationSequence: this.measurement.getSequence(), kind: definition.kind==='REPAIR_INDICATOR'?'INDICATOR_REPAIR':definition.kind, diagnosisId: request.diagnosisId, actorId: context.actorId, ...(definition.kind === 'STOP_AND_HANDOFF' ? { fingerprint: this.stopFingerprint(request.targetId, context.actorId) } : definition.kind === 'HANDOFF' ? { fingerprint: this.endpointFingerprint(request.targetId, context.actorId) } : {}) };
      delete this.verifications[request.targetId];
    }
    return plan;
  }
  getMaintenanceActor(targetId: string): string | undefined { return this.maintenanceRecords[targetId]?.actorId; }
  private conditionsForActor(targetId: string, actorId: string) {
    return this.adapter.getMaintenanceConditionsForActor?.(targetId, actorId) ?? this.adapter.getMaintenanceConditions(targetId);
  }
  private endpointFingerprint(targetId: string, actorId: string): string {
    const context = this.context(actorId), trusted = this.conditionsForActor(targetId, actorId);
    return JSON.stringify([context.sessionId, context.epoch, context.configDigest, Object.fromEntries(Object.entries(context.dependencies).filter(([key]) => key === `device:${targetId}` || key === `service:${targetId}` || key === `permission:${targetId}:${actorId}`)), trusted.conditions.isolated === true, trusted.role, actorId]);
  }
  private stopFingerprint(targetId: string, actorId: string): string {
    const state=this.adapter.getState(),safety=state.safety,context=this.context(actorId);
    return JSON.stringify([context.sessionId,context.epoch,context.configDigest,targetId,actorId,state.breakers[targetId],
      this.conditionsForActor(targetId,actorId).conditions.safeStop===true,
      safety?.enabled ? [safety.isolationDevices,safety.earthingDevices,safety.compartments,safety.portableEarths,safety.voltageTools,safety.pendingTasks] : null]);
  }
  prepareTeachingDisposition(targetId:string,modelId:string,settingId:string): (()=>boolean)|undefined {
    if(!modelId || !settingId)return undefined;
    const context=this.context(),sequence=this.measurement.getSequence(),generation=this.restoreGeneration;
    const diagnosis=this.diagnostic.getDiagnoses().slice().reverse().find(d=>d.submission.targetId===targetId && d.status==='SUPPORTED' && !!this.diagnostic.resolveEvidence(d.evidenceIds,context,false));
    if(!diagnosis)return undefined;
    let used=false;
    return ()=>{
      if(used)return false;used=true;const current=this.context();
      if(generation!==this.restoreGeneration || current.sessionId!==context.sessionId || current.epoch!==context.epoch || current.configDigest!==context.configDigest || current.actorId!==context.actorId || current.simTime!==context.simTime || this.measurement.getSequence()!==sequence)return false;
      this.maintenanceRecords[targetId]={simTime:context.simTime,observationSequence:sequence,kind:'MODEL_SETTING',modelId,settingId,diagnosisId:diagnosis.id,actorId:context.actorId,sessionId:context.sessionId,epoch:context.epoch,configDigest:context.configDigest};
      delete this.verifications[targetId];return true;
    };
  }
  /** Authorize immediately before a synchronous authoritative service command. Invoke once, only if it commits. */
  prepareServiceAction(targetId: string, action: 'CONFIRM' | 'RESTART'): (() => boolean) | undefined {
    if (!['CONFIRM', 'RESTART'].includes(action)) return undefined;
    const context = this.context(), sequence = this.measurement.getSequence(), generation = this.restoreGeneration;
    const diagnosis = this.diagnostic.getDiagnoses().slice().reverse().find(item => item.submission.targetId === targetId && item.status === 'SUPPORTED' && !!this.diagnostic.resolveEvidence(item.evidenceIds, context, false));
    if (!diagnosis || !this.adapter.getServiceStatus?.(targetId)) return undefined;
    let consumed = false;
    return () => {
      if (consumed) return false;
      consumed = true;
      const current = this.context();
      if (generation !== this.restoreGeneration || current.sessionId !== context.sessionId || current.epoch !== context.epoch || current.configDigest !== context.configDigest || current.simTime !== context.simTime || this.measurement.getSequence() !== sequence || !this.adapter.getServiceStatus?.(targetId)) return false;
      this.maintenanceRecords[targetId] = { simTime: current.simTime, observationSequence: sequence, kind: `SERVICE_${action}`, diagnosisId: diagnosis.id, actorId: context.actorId };
      delete this.verifications[targetId]; return true;
    };
  }
  /** Prepare before the authoritative command; invoke once only after Runner reports COMMITTED. Never changes physical state. */
  prepareOperatingConditionAction(targetId: string, action: 'BREAKER_CHARGE' | 'BREAKER_RESET' | 'KEY_INSERT' | 'SET_CONTROL_MODE'): (() => boolean) | undefined {
    const contract={BREAKER_CHARGE:{kind:'CONDITION_CHARGE',cause:'normalInterlock',value:'DISCHARGED',field:'spring_energy'},BREAKER_RESET:{kind:'CONDITION_RESET',cause:'normalInterlock',value:'TRIPPED',field:'trip_state'},KEY_INSERT:{kind:'CONDITION_KEY',cause:'normalKeyCondition',value:'EMPTY',field:'basic-state'},SET_CONTROL_MODE:{kind:'CONDITION_MODE',cause:'normalModeCondition',value:'REMOTE',field:'basic-state'}}[action];
    if(!contract)return undefined;
    const context=this.context(),breaker=this.adapter.getState().breakers[targetId];
    if(!breaker || (action==='BREAKER_CHARGE'?breaker.spring_energy!=='DISCHARGED':action==='BREAKER_RESET'?breaker.trip_state!=='TRIPPED':action==='KEY_INSERT'?!!breaker.keySlot:breaker.control_mode!=='REMOTE'))return undefined;
    const diagnosis=this.diagnostic.getDiagnoses().slice().reverse().find(item=>{
      const evidence=this.diagnostic.resolveEvidence(item.evidenceIds,context);
      return item.status==='SUPPORTED'&&item.submission.targetId===targetId&&item.submission.conclusion==='NORMAL_INTERLOCK'&&item.submission.causeCategory===contract.cause&&item.submittedAt<=context.simTime&&!!evidence&&evidence.every(e=>e.observation.targetId===targetId)&&evidence.some(e=>e.observation.value===contract.value&&this.points.some(p=>p.targetId===targetId&&p.id===e.observation.pointId&&p.field===contract.field&&(action==='KEY_INSERT'?p.id===`${targetId}:basic:key-slot`:action==='SET_CONTROL_MODE'?p.id===`${targetId}:basic:control-mode`:true)));
    });
    if(!diagnosis)return undefined;
    const sequence=this.measurement.getSequence(),generation=this.restoreGeneration;let consumed=false;
    return ()=>{
      if(consumed)return false;consumed=true;const current=this.context(),state=this.adapter.getState(),actual=state.breakers[targetId];
      if(generation!==this.restoreGeneration||current.sessionId!==context.sessionId||current.epoch!==context.epoch||current.actorId!==context.actorId||current.configDigest!==context.configDigest||current.simTime!==context.simTime||this.measurement.getSequence()!==sequence||!actual)return false;
      const key=actual.keySlot?state.keys[actual.keySlot]:undefined;
      const ready=action==='BREAKER_CHARGE'?actual.spring_energy==='CHARGED':action==='BREAKER_RESET'?actual.trip_state==='NOT_TRIPPED':action==='KEY_INSERT'?!!actual.keySlot&&key?.location===targetId&&key.linkedDevices.includes(targetId):actual.control_mode==='LOCAL';
      if(!ready)return false;
      this.maintenanceRecords[targetId]={simTime:current.simTime,observationSequence:sequence,kind:contract.kind,diagnosisId:diagnosis.id,actorId:context.actorId,sessionId:context.sessionId,epoch:context.epoch,configDigest:context.configDigest};delete this.verifications[targetId];return true;
    };
  }
  /** Compatibility hook for synchronous fixtures; assembled runtimes prepare before committing the command. */
  recordServiceAction(targetId: string, action: 'CONFIRM' | 'RESTART'): boolean {
    return this.prepareServiceAction(targetId, action)?.() ?? false;
  }
  private normalObservationSatisfied(targetId:string,evidenceIds:string[],context:DiagnosticContext):boolean {
    const diagnosis=this.diagnostic.getDiagnoses().slice().reverse().find(d=>d.submission.targetId===targetId);
    if(!diagnosis || diagnosis.status!=='SUPPORTED' || !['TRANSIENT_CLEARED','NORMAL_INTERLOCK'].includes(diagnosis.submission.conclusion) || !this.diagnostic.resolveEvidence(diagnosis.evidenceIds,context,false))return false;
    const old=this.diagnostic.resolveEvidence(diagnosis.evidenceIds,context,false)!;
    const sequence=Math.max(...old.map(e=>Number(e.observation.id.split(':')[1])));
    const fresh=this.diagnostic.resolveEvidence(evidenceIds,context);
    return !!fresh?.length && fresh.every(e=>e.observation.targetId===targetId && Number(e.observation.id.split(':')[1])>sequence && e.observation.observedAt>=diagnosis.submittedAt) && this.adapter.isTeachingObservationNormal?.(targetId,context.actorId)===true && !this.faults.getRegisteredFaults().some(f=>f.targetId===targetId && this.faults.isActive(f.id));
  }
  private verificationSatisfied(targetId: string, evidenceIds: string[], endpoint: VerificationResult['endpoint'], context: DiagnosticContext): boolean {
    if(endpoint==='NORMAL_OBSERVED')return this.normalObservationSatisfied(targetId,evidenceIds,context);
    const record = this.maintenanceRecords[targetId];
    if(record?.kind==='INDICATOR_REPAIR')return false;
    if (record?.kind === 'STOP_AND_HANDOFF' && endpoint !== 'SAFE_STOP') return false;
    const evidence = this.diagnostic.resolveEvidence(evidenceIds, context);
    const conditionCurrent = !(record?.kind.startsWith('CONDITION_') || record?.kind==='MODEL_SETTING') || (record.sessionId === context.sessionId && record.epoch === context.epoch && record.configDigest === context.configDigest);
    const fresh = !!record && record.simTime <= context.simTime && conditionCurrent && !!evidence && evidence.every(item => item.observation.targetId === targetId && Number(item.observation.id.split(':')[1]) > record.observationSequence && item.observation.observedAt >= record.simTime);
    const state = this.adapter.getState(), breaker = state.breakers[targetId];
    const conditions = record?.actorId ? this.conditionsForActor(targetId, record.actorId).conditions : {};
    const satisfied = endpoint === 'SAFE_STOP' ? record?.kind === 'STOP_AND_HANDOFF' && !!record.actorId && conditions.safeStop === true && this.conditionsForActor(targetId,record.actorId).role === 'LEARNER' && !!record.fingerprint && record.fingerprint === this.stopFingerprint(targetId,record.actorId) : endpoint === 'SAFE_HANDOFF' ? (record?.kind === 'HANDOFF' || record?.kind === 'handoff-protection') && !!record.actorId && conditions.isolated && !!record.fingerprint && record.fingerprint === this.endpointFingerprint(targetId, record.actorId) : endpoint === 'SERVICE_RESTORED' ? !!record?.kind.startsWith('SERVICE_') && !!record.diagnosisId && this.diagnostic.getDiagnosis(record.diagnosisId)?.status === 'SUPPORTED' && this.adapter.getServiceStatus?.(targetId) === 'AVAILABLE' && !!evidence?.some(item => this.points.some(point => point.id === item.observation.pointId && point.targetId === targetId && point.field === 'service-status') && item.observation.value === 'AVAILABLE') && !this.faults.getRegisteredFaults().some(def => def.targetId === targetId && this.faults.isActive(def.id)) : !!breaker && !this.faults.getRegisteredFaults().some(def => def.targetId === targetId && this.faults.isActive(def.id)) && breaker.trip_state === 'NOT_TRIPPED' && (breaker.contact === 'CLOSED' || breaker.spring_energy === 'CHARGED');
    const operatingReady = endpoint !== 'DEVICE_READY' || !record?.kind.startsWith('CONDITION_') || (!!record.actorId && this.adapter.isOperatingConditionReady?.(targetId, record.actorId) === true);
    const modelReady=record?.kind!=='MODEL_SETTING' || (endpoint==='DEVICE_READY' && !!record.actorId && this.adapter.isTeachingDispositionReady?.(targetId,record.actorId)===true);
    return !!(fresh && satisfied && operatingReady && modelReady);
  }
  verify(targetId: string, evidenceIds: string[], endpoint: VerificationResult['endpoint']) {
    const context = this.context(), record = this.maintenanceRecords[targetId];
    const result = this.diagnostic.verify(evidenceIds, endpoint==='NORMAL_OBSERVED' ? -1 : record ? record.simTime - 1 : Infinity, context, endpoint, this.verificationSatisfied(targetId, evidenceIds, endpoint, context));
    if (result.ok) this.verifications[targetId] = { evidenceIds: [...evidenceIds], verifiedAt: context.simTime, endpoint };
    return result;
  }
  getProgress(targetId: string): { observationCount: number; diagnosisCount: number; maintenanceDiagnosisId?: string; validEvidenceCount: number; supportedDiagnosis: boolean; maintenanceCompleted: boolean; verified: boolean; endpoint?: VerificationResult['endpoint'] } {
    const context = this.context(), record = this.verifications[targetId];
    const verified = !!record && record.verifiedAt <= context.simTime && this.verificationSatisfied(targetId, record.evidenceIds, record.endpoint, context);
    return {
      diagnosisCount: this.diagnostic.getDiagnoses().filter(item=>item.submission.targetId===targetId).length,
      ...(this.maintenanceRecords[targetId]?.diagnosisId ? {maintenanceDiagnosisId:this.maintenanceRecords[targetId].diagnosisId} : {}),
      validEvidenceCount: this.diagnostic.countUsableEvidence(targetId,context),
      observationCount:this.measurement.countObservations(targetId),
      supportedDiagnosis: this.diagnostic.getDiagnoses().some(item => item.submission.targetId === targetId && item.status === 'SUPPORTED'),
      maintenanceCompleted: !!this.maintenanceRecords[targetId], verified,
      ...(record ? { endpoint: record.endpoint } : {})
    };
  }
  /** Learner-owned observations and submissions only; never project fault definitions. */
  getView(targetId: string) {
    const context = this.context();
    return {
      evidence: this.diagnostic.getEvidence().filter(item => item.observation.targetId === targetId).map(item => ({ ...item, usable: this.diagnostic.isUsable(item, context) })),
      diagnoses: this.diagnostic.getDiagnoses().filter(item => item.submission.targetId === targetId),
      capacity:{measurements:this.measurement.getCapacity(),diagnostic:this.diagnostic.getCapacity()},
      progress: this.getProgress(targetId)
    };
  }
  exportState(): DeviceDiagnosticSnapshot { this.context(); return { schemaVersion: 1, verifications: JSON.parse(JSON.stringify(this.verifications)), deviceFacts: JSON.parse(JSON.stringify(this.deviceFacts)), measurements: this.measurement.exportState(), diagnostic: this.diagnostic.exportState(), maintenance: JSON.parse(JSON.stringify(this.maintenanceRecords)) }; }
  restoreState(value: unknown): void {
    const state = validateDiagnosticSnapshot(value), now = this.adapter.getContext().simTime;
    for (const [targetId, record] of Object.entries(state.maintenance)) {
      if (record.kind.startsWith('CONDITION_') && (record.simTime > now || (state.verifications?.[targetId]?.verifiedAt ?? 0) > now)) throw new Error('INVALID_DIAGNOSTIC_SNAPSHOT:futureCondition');
    }
    this.verifications = JSON.parse(JSON.stringify(state.verifications ?? {}));
    this.deviceFacts = JSON.parse(JSON.stringify(state.deviceFacts));
    this.measurement.restoreState(state.measurements);
    this.diagnostic.restoreState(state.diagnostic);
    this.maintenanceRecords = JSON.parse(JSON.stringify(state.maintenance));
    this.restoreGeneration += 1;
  }
}
