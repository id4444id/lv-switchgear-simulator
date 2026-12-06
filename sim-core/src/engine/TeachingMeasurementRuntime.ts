import { advanceLoadResponse, type LoadResponseState } from '../models/VoltageLoadResponse';
import type { TeachingMeasurementAdapter, TeachingMeasurementConfig, TeachingMeasurementSnapshot, TeachingModelSpec, TeachingObservationSample } from '../types/TeachingMeasurements';
import { validateTeachingMeasurementConfig } from '../config/teachingMeasurementValidation';
import { PowerQualityTrace } from '../models/PowerQualityTrace';
import { TransformerThermal } from '../models/TransformerThermal';
import { ThreePhaseTeachingModel } from '../models/ThreePhaseTeachingModel';
import { ConnectionThermal } from '../models/ConnectionThermal';
const INVALID_TRACE_FINGERPRINT = 'INVALIDATED_BY_ENGINE_FACT_CHANGE';
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const at = (v: unknown, path: string): unknown => path.split('.').reduce<unknown>((a,k) => a && typeof a === 'object' && Object.prototype.hasOwnProperty.call(a,k) ? (a as Record<string,unknown>)[k] : undefined,v);
/** No clock or electrical state owner. Call sync before changing electrical facts, then after. */
export class TeachingMeasurementRuntime {
  private readonly specs: TeachingModelSpec[];
  private thermal = new Map<string, TransformerThermal | ConnectionThermal>();
  private fingerprints: Record<string,string> = {};
  private histories: Record<string,TeachingObservationSample[]> = {};
  private loadResponses: Record<string,LoadResponseState> = {};
  private time: number;
  private selectedSettings: Record<string,string> = {};
  private observationTimes: Record<string,number[]> = {};
  private readonly baselineSpecs: TeachingModelSpec[];
  constructor(config: TeachingMeasurementConfig, private readonly sceneId: string, private readonly adapter: TeachingMeasurementAdapter) {
    validateTeachingMeasurementConfig(config);
    const scene = config.scenes.find(s => s.sceneId === sceneId);
    this.specs = clone(scene?.models ?? []); this.baselineSpecs=clone(this.specs); this.time = this.now();
    for (const s of this.specs) {
      this.histories[s.pointId] = [];
      if (s.kind === 'TRANSFORMER_THERMAL') this.thermal.set(s.id,new TransformerThermal(s.profile,s.initialTemperatureC));
      if (s.kind === 'CONNECTION_THERMAL') this.thermal.set(s.id,new ConnectionThermal(s.profile,s.initialTemperatureC));
      if (s.kind === 'TRACE') {
        this.fingerprints[s.id] = this.fingerprint(s);
        if(s.loadResponse) this.loadResponses[s.id]=this.response(s,{elapsedLowMs:0,dropped:false,history:[]},this.time,this.time);
        if (s.profile.samples.some(event => event.timeMs === this.time)) this.append(s.pointId,this.trace(s,this.time));
      }
    }
  }
  /** Only declared virtual profiles are accepted; caller owns learner authorization. */
  applyVirtualSetting(modelId:string, settingId:string): void {
    const index=this.specs.findIndex(s=>s.id===modelId);
    const base=this.baselineSpecs[index];
    const setting=base?.virtualSettings?.find(x=>x.id===settingId);
    if(base?.kind==='TRACE' && settingId==='manual-restart' && base.loadResponse?.restart==='MANUAL') {
      if(base.localDeviceFault?.active)throw new Error('LOCAL_DEVICE_FAULT_PERSISTENT');
      const responseReserve=2*(base.profile.samples.filter(e=>e.timeMs>this.now()).length+(base.profile.endMs>this.now()?1:0)+1);
      if((this.peekLoadResponse(base.id)?.history.length ?? 0)+responseReserve>=12000)throw new Error('TEACHING_HISTORY_CAPACITY');
      this.sync();const sample=this.trace(base,this.time);
      if(sample.quality!=='VALID' || typeof sample.value!=='number' || sample.value/base.profile.referenceV<base.loadResponse.minimumPu)throw new Error('RESTART_VOLTAGE_UNCONFIRMED');
      this.loadResponses[base.id]={elapsedLowMs:0,dropped:false,history:[...this.loadResponses[base.id].history,{simTime:this.time,status:'HOLDING'}]};this.selectedSettings[modelId]=settingId;return;
    }
    if(!setting || base.kind==='TRACE') throw new Error('UNDECLARED_VIRTUAL_SETTING');
    const members=this.baselineSpecs.map((spec,index)=>({spec,index})).filter(x=>x.index===index || (!!base.settingGroupId && x.spec.settingGroupId===base.settingGroupId));
    const staged=members.map(({spec,index})=>{
      const control=spec.virtualSettings?.find(x=>x.id===settingId);
      if(!control || spec.kind==='TRACE')throw new Error('INVALID_VIRTUAL_SETTING_GROUP');
      return {index,candidate:{...clone(spec),input:{...spec.input,...clone(control.input ?? {})},...('sensor' in spec?{sensor:{...spec.sensor,...clone(control.sensor ?? {})}}:{})} as TeachingModelSpec};
    });
    validateTeachingMeasurementConfig({version:1,scenes:[{sceneId:this.sceneId,models:staged.map(x=>x.candidate)}]});
    this.sync();for(const {index,candidate} of staged){this.specs[index]=candidate;this.selectedSettings[candidate.id]=settingId;}

  }
  canManualRestart(modelId:string):boolean {
    const spec=this.specs.find(s=>s.id===modelId);if(!spec || spec.kind!=='TRACE' || !spec.loadResponse || spec.localDeviceFault?.active)return false;
    const sample=this.trace(spec,this.now());return sample.quality==='VALID' && typeof sample.value==='number' && sample.value/spec.profile.referenceV>=spec.loadResponse.minimumPu;
  }
  /** Pure projection of declared virtual thermal demands; never actuates fan, alarm contacts or protection. */
  getModelStatus(modelId:string) {
    const spec=this.specs.find(s=>s.id===modelId);if(!spec || spec.kind!=='TRANSFORMER_THERMAL')return undefined;
    const now=this.now();if(now<this.time)throw new Error('TEACHING_TIME_REVERSED');
    const model=TransformerThermal.restore(spec.profile,this.thermal.get(spec.id)!.exportState()),energized=this.energized(spec);
    if(energized!==undefined)model.advance((now-this.time)/1000,{...spec.input,energized});
    const reading=model.observe(spec.sensor),quality=energized===undefined?'UNKNOWN':reading.quality;
    const demands=quality==='VALID'?model.teachingThresholds():{alarm:null,fanDemand:null,protectionDemand:null};
    return {kind:'VIRTUAL_THERMAL_CONTROL' as const,quality,simTime:now,temperatureC:quality==='VALID'?reading.valueC:null,...demands,actualFanRunning:spec.input.fanRunning,
      profileThresholds:{fanOnC:spec.profile.fanOnC,alarmC:spec.profile.alarmC,protectionC:spec.profile.protectionC,unit:'°C'},
      alarmContactFeedback:'NOT_MODELLED',protectionTripFeedback:'NOT_MODELLED',
      scope:'声明虚拟集中参数温度模型；温控需求不等于风机、告警接点或保护已动作；风机运行是独立声明遥测；阈值不是实机定值'};
  }
  getSelectedSetting(modelId:string):string|undefined { return this.specs.some(s=>s.id===modelId) ? this.selectedSettings[modelId] ?? 'baseline':undefined; }
  getModelFields(modelId:string): Record<string,unknown> {
    const spec=this.specs.find(s=>s.id===modelId); if(!spec)return {};
    const h=this.histories[spec.pointId] ?? [], last=h[h.length-1];
    let previous:TeachingObservationSample|undefined;for(let i=h.length-2;i>=0;i--){if(last && h[i].simTime<last.simTime && h[i].quality==='VALID'){previous=h[i];break;}}
    const reading=this.peek(spec.pointId,spec.targetId);
    const numeric=reading?.quality==='VALID' && typeof reading.value==='number' ? reading.value : undefined;
    const cooling=last?.quality==='VALID' && typeof last.value==='number' && typeof previous?.value==='number' && last.simTime-previous.simTime>=600000 && last.value<previous.value;
    let within=false,normalBoundarySource='DECLARED_PROFILE',currentComparisonMode='NOT_CURRENT_OUTPUT';
    if(numeric!==undefined && !spec.localDeviceFault?.active) {
      if(spec.kind==='TRACE'){const range=spec.profile.normalRangeV??[207,253];normalBoundarySource=spec.profile.normalRangeV?'DECLARED_PROFILE':'LEGACY_VIRTUAL_COMPATIBILITY_DEFAULT';within=numeric>=range[0]&&numeric<=range[1];}
      else if(spec.kind==='THREE_PHASE') {
        if(spec.output==='phaseV' || spec.output==='lineV'){const declared=spec.output==='phaseV'?spec.profile.normalPhaseRangeV:spec.profile.normalLineRangeV;const range=declared??(spec.output==='phaseV'?[207,253]:[207*Math.sqrt(3),253*Math.sqrt(3)]);normalBoundarySource=declared?'DECLARED_PROFILE':'LEGACY_VIRTUAL_COMPATIBILITY_DEFAULT';within=numeric>=range[0]&&numeric<=range[1];}
        else if(spec.profile.compareCurrentImbalance===true || (spec.profile.compareCurrentImbalance===undefined && spec.profile.normalCurrentImbalancePu!==undefined)){currentComparisonMode='DECLARED_IMBALANCE';const assessment=new ThreePhaseTeachingModel(spec.profile).teachingAssessment({...spec.input,sourcePhaseV:this.energized(spec)===true?spec.input.sourcePhaseV:[0,0,0]});within=assessment.imbalanceWithinTeachingRange===true;}
        else if(spec.profile.compareCurrentImbalance===false){currentComparisonMode='MODEL_ENVELOPE_ONLY';within=numeric>=0 && numeric<=spec.profile.maxPhaseV/spec.profile.minResistanceOhm;}
        else {currentComparisonMode='LEGACY_NOT_ASSESSED';normalBoundarySource='LEGACY_VIRTUAL_COMPATIBILITY_DEFAULT';within=true;}
      } else if(spec.kind==='TRANSFORMER_THERMAL')within=numeric<spec.profile.alarmC;
      else {normalBoundarySource=spec.profile.normalMaximumTemperatureC!==undefined?'DECLARED_PROFILE':'LEGACY_VIRTUAL_COMPATIBILITY_DEFAULT';within=numeric<(spec.profile.normalMaximumTemperatureC??80);}
    }
    const status=spec.kind==='TRACE' && spec.loadResponse ? this.peekLoadResponse(modelId)?.status : undefined;
    return {simTime:this.now(),observationAgeMs:this.observationTimes[spec.pointId]?.length ? this.now()-this.observationTimes[spec.pointId].slice(-1)[0]:-1,historyUsed:Math.max(h.length,(this.observationTimes[spec.pointId] ?? []).length),historyLimit:12000,historyReserved:spec.kind==='TRACE'?spec.profile.samples.filter(e=>e.timeMs>this.time).length+(spec.profile.endMs>this.time?1:0):0,selectedSetting:this.selectedSettings[modelId] ?? 'baseline',observationCount:(this.observationTimes[spec.pointId] ?? []).length,lastObservationTime:this.observationTimes[spec.pointId]?.slice(-1)[0] ?? -1,readingQuality:reading?.quality ?? 'UNKNOWN',readingValue:numeric ?? null,
      cooling,stable:!!(last && previous && last.quality==='VALID' && last.simTime-previous.simTime>=600000 && typeof last.value==='number' && typeof previous.value==='number' && Math.abs(last.value-previous.value)<1),
      localDeviceFaultActive:spec.localDeviceFault?.active===true,restartReady:this.canManualRestart(modelId),normalBoundarySource,currentComparisonMode,withinTeachingRange:within,
      ...(status?{loadResponseStatus:status}:{})};
  }
  private now(): number { const t = this.adapter.getSimTime(); if (!Number.isFinite(t) || t < 0) throw new Error('INVALID_TEACHING_TIME'); return t; }
  private fingerprint(s: Extract<TeachingModelSpec,{kind:'TRACE'}>): string {
    const state = this.adapter.getState();
    return JSON.stringify([at(state,`nodes.${s.nodeId}.energized`), ...s.conditionKeys.map(k => at(state,k) ?? null)]);
  }
  private energized(s: TeachingModelSpec): boolean | undefined {
    const state=this.adapter.getState();
    if(s.energizationDeviceId !== undefined) {
      const contact=at(state,`breakers.${s.energizationDeviceId}.contact`) ?? at(state,`switches.${s.energizationDeviceId}.contact`);
      if(contact === 'OPEN') return false;
      if(contact !== 'CLOSED') return undefined;
    }
    const v=at(state,`nodes.${s.nodeId}.energized`); return typeof v === 'boolean' ? v : undefined;
  }
  private trace(s: Extract<TeachingModelSpec,{kind:'TRACE'}>, time: number, authenticatedFingerprint = this.fingerprints[s.id]): TeachingObservationSample {
    const known = this.energized(s) === true && this.fingerprint(s) === authenticatedFingerprint && s.conditionKeys.every(k => at(this.adapter.getState(), k) !== undefined);
    const r = new PowerQualityTrace(s.profile).read(time,s.pointId,known ? s.profile.conditionId : '');
    return { value:r.value, unit:r.unit, quality:r.quality, sourceId:r.sourceId, message:r.reason ?? '虚拟教学录波', simTime:time };
  }
  private response(s: Extract<TeachingModelSpec,{kind:'TRACE'}>, state:LoadResponseState, from:number, to:number, fp=this.fingerprints[s.id]):LoadResponseState {
    if(s.localDeviceFault?.active){const result=clone(state);result.elapsedLowMs=0;result.dropped=true;if(result.history[result.history.length-1]?.status!=='DROPPED')result.history.push({simTime:from,status:'DROPPED'});return result;}
    const result=advanceLoadResponse(s.loadResponse!,state,from,to,t=>{const r=this.trace(s,t,fp);return r.quality==='VALID' ? (r.value as number)/s.profile.referenceV : null;},[s.profile.startMs,...s.profile.samples.map(r=>r.timeMs),s.profile.endMs]);
    return result;
  }
  /** Projects to the current official clock without committing history or latch state. */
  peekLoadResponse(modelId:string) {
    const s=this.specs.find(s=>s.id===modelId);
    if(!s || s.kind!=='TRACE' || !s.loadResponse)return undefined;
    const next=this.now();if(next<this.time)throw new Error('TEACHING_TIME_REVERSED');
    const projected=this.response(s,this.loadResponses[s.id],this.time,next);
    return {profile:clone(s.loadResponse),status:projected.history[projected.history.length-1].status,history:clone(projected.history)};
  }
  getLoadResponseHistory(modelId:string) { return clone(this.loadResponses[modelId]?.history ?? []); }
  sync(): void {
    const next = this.now(); if(next < this.time) throw new Error('TEACHING_TIME_REVERSED');
    // Stage every update so an invalid input cannot partially advance other assets.
    const staged = new Map<string,TransformerThermal | ConnectionThermal>();
    const fingerprints = clone(this.fingerprints);
    const responses = clone(this.loadResponses);
    const events: {pointId:string; sample:TeachingObservationSample}[] = [];
    for (const s of this.specs) {
      const energized = this.energized(s);
      if(s.kind === 'TRACE') {
        if (this.fingerprint(s) !== fingerprints[s.id]) fingerprints[s.id] = INVALID_TRACE_FINGERPRINT;
        if(s.loadResponse) responses[s.id]=this.response(s,responses[s.id],this.time,next,fingerprints[s.id]);
        for(const event of s.profile.samples) if(event.timeMs > this.time && event.timeMs <= next) events.push({pointId:s.pointId,sample:this.trace(s,event.timeMs,fingerprints[s.id])});
        if(s.profile.endMs > this.time && s.profile.endMs <= next) events.push({pointId:s.pointId,sample:this.trace(s,s.profile.endMs,fingerprints[s.id])});
      } else if(s.kind === 'TRANSFORMER_THERMAL') {
        const x = TransformerThermal.restore(s.profile,this.thermal.get(s.id)!.exportState());
        if(energized !== undefined) x.advance((next-this.time)/1000,{...s.input,energized}); staged.set(s.id,x);
      } else if(s.kind === 'CONNECTION_THERMAL') {
        const x = ConnectionThermal.restore(s.profile,this.thermal.get(s.id)!.exportState());
        if(energized !== undefined) x.advance((next-this.time)/1000,{...s.input,currentA:energized ? s.input.currentA : 0}); staged.set(s.id,x);
      }
    }
    for(const [id,x] of staged) this.thermal.set(id,x);
    this.fingerprints = fingerprints; this.loadResponses=responses;
    for(const e of events) this.append(e.pointId,e.sample);
    this.time = next;
  }
  private append(pointId:string,sample:TeachingObservationSample): void {
    const h = this.histories[pointId]; const last = h[h.length-1];
    if(!last || JSON.stringify(last) !== JSON.stringify(sample)) h.push(clone(sample));
  }
  read(pointId:string,targetId?:string): TeachingObservationSample | undefined {
    const spec=this.specs.find(s=>s.pointId===pointId && (targetId===undefined || s.targetId===targetId));
    if(spec) {
      const used=Math.max(this.histories[pointId]?.length ?? 0,this.observationTimes[pointId]?.length ?? 0);
      this.now();
      const pending=spec.kind==='TRACE'?spec.profile.samples.filter(e=>e.timeMs>this.time).length+(spec.profile.endMs>this.time?1:0):0;
      if(used+pending>=12000)throw new Error('TEACHING_HISTORY_CAPACITY');
    }

    const parameter=this.parameterSample(pointId,targetId);if(parameter){this.sync();return parameter;}
    return spec ? this.sample(pointId,targetId,true) : undefined;
  }
  private parameterSample(pointId:string,targetId?:string):TeachingObservationSample|undefined {
    const device=this.specs.find(s=>s.kind==='TRACE' && s.deviceFaultPointId===pointId && (targetId===undefined || s.targetId===targetId));
    if(device)return {value:device.localDeviceFault?.active?'ACTIVE':'CLEAR',quality:'VALID',unit:null,sourceId:device.profile.sourceId,message:'仅声明虚拟装置restart-controller状态；无真实电梯安全回路映射',simTime:this.now()};
    const trace=this.specs.find(s=>s.kind==='TRACE' && s.responsePointId===pointId && (targetId===undefined || s.targetId===targetId));
    if(trace && trace.kind==='TRACE' && trace.loadResponse) {
      const response=this.peekLoadResponse(trace.id);return {value:response?.status ?? null,quality:response?'VALID':'UNKNOWN',unit:null,sourceId:trace.profile.sourceId,message:'声明负荷耐受响应，不等同于正式服务恢复',simTime:this.now()};
    }
    const model=this.specs.find(s=>s.parameterPoints?.some(p=>p.pointId===pointId) && (targetId===undefined || s.targetId===targetId));
    if(model && 'input' in model) {
      const point=model.parameterPoints!.find(p=>p.pointId===pointId)!;
      const raw=at(point.field.startsWith('sensor.')?model:model.input,point.field);const value=raw===null && point.nullLabel ? point.nullLabel:raw;
      return {value:typeof value==='number'||typeof value==='boolean'||typeof value==='string'?value:null,quality:typeof value==='number'||typeof value==='boolean'||typeof value==='string'?'VALID':'UNKNOWN',unit:point.unit,sourceId:model.profile.sourceId,message:'声明的虚拟输入遥测；不是现场传感器',simTime:this.now()};
    }
    return undefined;
  }
  /** Monitoring render is not a learner observation and must not mutate sampled history. */
  peek(pointId:string,targetId?:string): TeachingObservationSample | undefined {
    const parameter=this.parameterSample(pointId,targetId);if(parameter)return parameter;
    const savedResponses=this.loadResponses; this.loadResponses=clone(this.loadResponses);
    const committed = { thermal:this.thermal,histories:this.histories,time:this.time,fingerprints:this.fingerprints };
    // A temporary state isolates rendering frequency from thermal integration and trace history.
    this.thermal = new Map(this.thermal); this.histories = Object.fromEntries(this.specs.map(s=>[s.pointId,[]]));
    try { return this.sample(pointId,targetId,false); }
    finally { this.loadResponses=savedResponses; this.thermal=committed.thermal; this.histories=committed.histories; this.time=committed.time; this.fingerprints=committed.fingerprints; }
  }
  private sample(pointId:string,targetId:string | undefined,record:boolean): TeachingObservationSample | undefined {
    this.sync(); const s = this.specs.find(x => x.pointId === pointId && (targetId === undefined || x.targetId === targetId)); if(!s) return undefined;
    let result: TeachingObservationSample;
    const energized = this.energized(s);
    if(s.kind === 'TRACE') result = this.trace(s,this.time);
    else if(s.kind === 'THREE_PHASE') {
      const r = new ThreePhaseTeachingModel(s.profile).solve({...s.input,sourcePhaseV:energized === true ? s.input.sourcePhaseV : [0,0,0]});
      const value = s.output === 'neutralCurrentA' ? r.neutralCurrentA : r[s.output][s.phase!];
      const quality = energized === undefined || value === null ? 'UNKNOWN' : r.quality;
      result = {value:quality === 'VALID' ? value : null,quality,unit:s.output.includes('current') || s.output === 'neutralCurrentA' ? 'A':'V',sourceId:r.sourceId,message:r.reason ?? '虚拟教学三相模型',simTime:this.time};
    } else {
      const x = this.thermal.get(s.id)!;
      const r = s.kind === 'TRANSFORMER_THERMAL' ? (x as TransformerThermal).observe(s.sensor) : (x as ConnectionThermal).observe(s.sensor.quality,s.sensor.biasC,s.sensor.measurementConditionsValid);
      result = {value:energized === undefined ? null:r.valueC,quality:energized === undefined ? 'UNKNOWN':r.quality,unit:'°C',sourceId:r.sourceId,message:'虚拟教学温度模型；负荷及传感器为声明的虚拟输入，设备绑定仅作隔离约束；温度证据不能单独推断机械根因',simTime:this.time};
    }
    if(record) {this.append(pointId,result);(this.observationTimes[pointId] ??= []).push(this.time);} return clone(result);
  }
  getHistory(pointId:string): TeachingObservationSample[] { return clone(this.histories[pointId] ?? []); }
  exportState(): TeachingMeasurementSnapshot { this.sync(); return {version:1,sceneId:this.sceneId,simTime:this.time,selectedSettings:clone(this.selectedSettings),observationTimes:clone(this.observationTimes),models:Object.fromEntries([...this.thermal].map(([id,x])=>[id,x.exportState()])),fingerprints:clone(this.fingerprints),histories:clone(this.histories),...(Object.keys(this.loadResponses).length?{loadResponses:clone(this.loadResponses)}:{})}; }
  private validated(state: TeachingMeasurementSnapshot): Map<string,TransformerThermal | ConnectionThermal> {
    if(!state || state.version !== 1 || state.sceneId !== this.sceneId || !Number.isFinite(state.simTime) || state.simTime < 0 || !state.models || !state.histories || !state.fingerprints || Object.keys(state).some(k=>!['version','sceneId','simTime','models','histories','fingerprints','loadResponses','selectedSettings','observationTimes'].includes(k))) throw new Error('INVALID_TEACHING_SNAPSHOT');
    const exact = (obj:object, keys:string[]) => {if(Object.keys(obj).sort().join('\0') !== keys.sort().join('\0')) throw new Error('INVALID_TEACHING_SNAPSHOT_KEYS');};
    exact(state.models,this.specs.filter(s=>s.kind === 'TRANSFORMER_THERMAL' || s.kind === 'CONNECTION_THERMAL').map(s=>s.id));
    exact(state.fingerprints,this.specs.filter(s=>s.kind === 'TRACE').map(s=>s.id)); exact(state.histories,this.specs.map(s=>s.pointId));
    const expectedResponses=this.specs.filter(s=>s.kind==='TRACE'&&s.loadResponse).map(s=>s.id);
    exact(state.loadResponses ?? {},expectedResponses);
    for(const id of expectedResponses) {
      const r=state.loadResponses![id];
      if(!r || Object.keys(r).sort().join(',')!=='dropped,elapsedLowMs,history' || typeof r.dropped!=='boolean' || !Number.isFinite(r.elapsedLowMs) || r.elapsedLowMs<0 || r.elapsedLowMs>state.simTime || !Array.isArray(r.history) || !r.history.length || r.history.length>12000) throw new Error('INVALID_LOAD_RESPONSE_STATE');
      const spec=this.specs.find(s=>s.id===id) as Extract<TeachingModelSpec,{kind:'TRACE'}>;
      const last=r.history[r.history.length-1].status;
      if((last==='HOLDING'&&r.dropped) || (['DROPPED','PENDING_MANUAL_RESTART'].includes(last)&&!r.dropped) || (last==='PENDING_MANUAL_RESTART'&&spec.loadResponse!.restart!=='MANUAL'))throw new Error('INVALID_LOAD_RESPONSE_STATE');
      let previous=-1;
      for(const e of r.history){if(!e || Object.keys(e).sort().join(',')!=='simTime,status' || !Number.isFinite(e.simTime) || e.simTime<0 || e.simTime<previous || e.simTime>state.simTime || !['HOLDING','DROPPED','PENDING_MANUAL_RESTART','UNKNOWN'].includes(e.status))throw new Error('INVALID_LOAD_RESPONSE_HISTORY');previous=e.simTime;}
    }
    for(const [point,times] of Object.entries(state.observationTimes ?? {})) {
      if(!this.specs.some(s=>s.pointId===point) || !Array.isArray(times) || times.length>12000 || times.some((t,i)=>!Number.isFinite(t)||t<0||t>state.simTime||(i>0&&t<times[i-1])))throw new Error('INVALID_TEACHING_OBSERVATION_TIMES');
    }
    for(const m of this.baselineSpecs.filter(s=>s.settingGroupId)) {
      if(this.baselineSpecs.some(s=>s.settingGroupId===m.settingGroupId && (state.selectedSettings?.[s.id] ?? 'baseline')!==(state.selectedSettings?.[m.id] ?? 'baseline')))throw new Error('INCONSISTENT_SETTING_GROUP_STATE');
    }
    for(const [id,setting] of Object.entries(state.selectedSettings ?? {})) {
      if(!(this.baselineSpecs.find(s=>s.id===id)?.virtualSettings?.some(x=>x.id===setting) || (setting==='manual-restart' && this.baselineSpecs.some(s=>s.id===id && s.kind==='TRACE' && s.loadResponse?.restart==='MANUAL')))) throw new Error('INVALID_VIRTUAL_SETTING_STATE');
    }
    const staged = new Map<string,TransformerThermal | ConnectionThermal>();
    for(const s of this.specs) {
      if(s.kind === 'TRANSFORMER_THERMAL' || s.kind === 'CONNECTION_THERMAL') {
        const model=state.models[s.id];
        if(!model || Object.keys(model).sort().join(',') !== 'elapsedSeconds,profileId,trueTemperatureC') throw new Error('INVALID_TEACHING_MODEL_STATE');
        const elapsedExcess = model.elapsedSeconds - state.simTime / 1000;
        const roundoff = Number.EPSILON * Math.max(1,state.simTime / 1000) * 64;
        // Summed dt/1000 may slightly exceed totalMs/1000; a future millisecond is never roundoff.
        if(elapsedExcess > roundoff || elapsedExcess >= 0.001) throw new Error('INVALID_TEACHING_MODEL_STATE');
      }
      if(s.kind === 'TRANSFORMER_THERMAL') staged.set(s.id,TransformerThermal.restore(s.profile,state.models[s.id]));
      if(s.kind === 'CONNECTION_THERMAL') staged.set(s.id,ConnectionThermal.restore(s.profile,state.models[s.id]));
      if(s.kind === 'TRACE') { const fp = state.fingerprints[s.id]; if(typeof fp !== 'string' || (fp !== INVALID_TRACE_FINGERPRINT && (!Array.isArray(JSON.parse(fp)) || JSON.parse(fp).length !== s.conditionKeys.length+1))) throw new Error('INVALID_TEACHING_FINGERPRINT'); }
      const h=state.histories[s.pointId]; if(!Array.isArray(h) || h.length>12000) throw new Error('INVALID_TEACHING_HISTORY'); let previous=-1;
      const unit=s.kind==='TRACE'?'V':s.kind==='THREE_PHASE'?(s.output==='currentA'||s.output==='neutralCurrentA'?'A':'V'):'°C';
      for(const r of h) {
        if(!r || !Number.isFinite(r.simTime) || r.simTime < previous || r.simTime > state.simTime || r.simTime < 0 || r.unit!==unit || r.sourceId!==s.profile.sourceId || typeof r.message!=='string' || !['VALID','UNKNOWN','FAILED','STALE'].includes(r.quality) || (r.quality==='VALID' ? typeof r.value !== 'number'||!Number.isFinite(r.value) : r.value !== null) || Object.keys(r).some(k=>!['simTime','unit','sourceId','message','quality','value'].includes(k))) throw new Error('INVALID_TEACHING_HISTORY');
        previous=r.simTime;
      }
    }
    return staged;
  }
  validateState(state: TeachingMeasurementSnapshot): void { this.validated(state); }
  restoreState(state: TeachingMeasurementSnapshot): void { const copy=clone(state); const staged=this.validated(copy); this.thermal=staged; this.time=copy.simTime; this.histories=copy.histories; this.fingerprints=copy.fingerprints; this.loadResponses=copy.loadResponses ?? {}; this.selectedSettings=copy.selectedSettings ?? {};this.observationTimes=copy.observationTimes ?? {};
    for(let i=0;i<this.specs.length;i++) {
      const base=clone(this.baselineSpecs[i]); const selected=base.virtualSettings?.find(x=>x.id===this.selectedSettings[base.id]);
      this.specs[i]=selected ? {...base,...('input' in base ? {input:{...base.input,...selected.input}}:{}),...('sensor' in base?{sensor:{...base.sensor,...selected.sensor}}:{})} as TeachingModelSpec : base;
    }
  }
}
