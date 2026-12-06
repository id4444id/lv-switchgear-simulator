import { validateLoadResponseProfile } from '../models/VoltageLoadResponse';
import type { TopologyConfig } from '../types';
import type { TeachingMeasurementConfig, TeachingModelSpec } from '../types/TeachingMeasurements';
import { PowerQualityTrace } from '../models/PowerQualityTrace';
import { TransformerThermal } from '../models/TransformerThermal';
import { ThreePhaseTeachingModel } from '../models/ThreePhaseTeachingModel';
import { ConnectionThermal } from '../models/ConnectionThermal';
export function validateTeachingMeasurementConfig(value: unknown, topology?: TopologyConfig): asserts value is TeachingMeasurementConfig {
  const c = value as TeachingMeasurementConfig;
  if (!c || c.version !== 1 || !Array.isArray(c.scenes)) throw new Error('INVALID_TEACHING_CONFIG');
  const scenes = new Set<string>();
  for (const s of c.scenes) {
    if (!s.sceneId || scenes.has(s.sceneId) || !Array.isArray(s.models)) throw new Error('INVALID_TEACHING_SCENE');
    scenes.add(s.sceneId); const ids = new Set<string>(), points = new Set<string>();
    for (const m of s.models) {
      if (![m.id,m.targetId,m.pointId,m.nodeId].every(x => typeof x === 'string' && !!x.trim()) || m.provenance !== 'VIRTUAL_TEACHING_SETTING' || ids.has(m.id) || points.has(m.pointId)) throw new Error('INVALID_TEACHING_BINDING');
      if(topology && (!topology.devices.some(d=>d.id===m.targetId) || !topology.nodes.some(n=>n.id===m.nodeId))) throw new Error(`INVALID_TEACHING_TOPOLOGY_BINDING:${m.id}`);
      if(m.energizationDeviceId !== undefined && (typeof m.energizationDeviceId !== 'string' || !m.energizationDeviceId.trim() || (topology && !topology.devices.some(d=>d.id===m.energizationDeviceId && ['ACB_DRAWOUT','ACB_DRAWOUT_WITH_LOTO','SWITCH_FIXED_ROTARY'].includes(d.type))))) throw new Error(`INVALID_TEACHING_ENERGIZATION_DEVICE:${m.id}`);
      if(m.localDeviceFault!==undefined && (m.kind!=='TRACE' || !m.localDeviceFault || typeof m.localDeviceFault.active!=='boolean' || m.localDeviceFault.component!=='restart-controller' || Object.keys(m.localDeviceFault).some(k=>!['active','component'].includes(k))))throw new Error('INVALID_LOCAL_DEVICE_FAULT');
      if(m.settingGroupId!==undefined && (typeof m.settingGroupId!=='string' || !m.settingGroupId.trim() || m.kind!=='THREE_PHASE'))throw new Error('INVALID_SETTING_GROUP');
      ids.add(m.id); points.add(m.pointId); validateModel(m);
      for(const pointId of [m.responsePointId,m.deviceFaultPointId])if(pointId!==undefined){
        if(m.kind!=='TRACE' || !m.loadResponse || typeof pointId!=='string' || !pointId.trim() || points.has(pointId))throw new Error('INVALID_TRACE_FACT_POINT');
        points.add(pointId);
      }
      if(m.parameterPoints !== undefined) {
        if(m.kind==='TRACE' || !Array.isArray(m.parameterPoints))throw new Error('INVALID_PARAMETER_POINTS');
        for(const point of m.parameterPoints) {
          if(!point || typeof point.pointId!=='string' || !point.pointId || points.has(point.pointId) || typeof point.field!=='string' || point.field.split('.').some(k=>['__proto__','prototype','constructor'].includes(k)) || (()=>{const value=point.field.split('.').reduce<unknown>((v,k)=>v && typeof v==='object'?(v as Record<string,unknown>)[k]:undefined,point.field.startsWith('sensor.')?m:m.input);return !['number','boolean','string'].includes(typeof value) && !(value===null && typeof point.nullLabel==='string');})() || !(point.unit===null || typeof point.unit==='string'))throw new Error('INVALID_PARAMETER_POINT');
          points.add(point.pointId);
        }
      }
      if(m.virtualSettings !== undefined) {
        if(!Array.isArray(m.virtualSettings) || m.kind==='TRACE') throw new Error('INVALID_VIRTUAL_SETTINGS');
        const settingIds=new Set<string>();
        for(const setting of m.virtualSettings) {
          if(!setting || typeof setting.id!=='string' || !setting.id.trim() || settingIds.has(setting.id) || typeof setting.label!=='string' || !setting.label.trim() || Object.keys(setting).some(k=>!['id','label','input','sensor'].includes(k))) throw new Error('INVALID_VIRTUAL_SETTING');
          settingIds.add(setting.id);
          for(const [key,patch] of [['input',setting.input],['sensor',setting.sensor]] as const) {
            if(patch !== undefined && (!patch || typeof patch!=='object' || Array.isArray(patch) || !(key in m) || Object.keys(patch).some(k=>!Object.prototype.hasOwnProperty.call((m as unknown as Record<string,unknown>)[key],k)))) throw new Error('INVALID_VIRTUAL_SETTING_FIELD');
          }
          validateModel({...m,input:{...m.input,...setting.input},...('sensor' in m?{sensor:{...m.sensor,...setting.sensor}}:{})} as TeachingModelSpec);
        }
      }
    }
    for(const m of s.models.filter(x=>x.settingGroupId)) {
      const peers=s.models.filter(x=>x.settingGroupId===m.settingGroupId);
      if(peers.some(p=>p.kind!==m.kind || p.targetId!==m.targetId || p.nodeId!==m.nodeId || p.energizationDeviceId!==m.energizationDeviceId || !('input' in p) || !('input' in m) || JSON.stringify(p.input)!==JSON.stringify(m.input) || JSON.stringify(p.virtualSettings)!==JSON.stringify(m.virtualSettings)))throw new Error('INCONSISTENT_SETTING_GROUP');
    }
  }
}
function validateModel(m: TeachingModelSpec): void {
  switch (m.kind) {
    case 'TRACE': if(m.loadResponse !== undefined) validateLoadResponseProfile(m.loadResponse); new PowerQualityTrace(m.profile); if(m.profile.pointId !== m.pointId || !Array.isArray(m.conditionKeys) || !m.conditionKeys.length || m.conditionKeys.some(k => typeof k !== 'string' || !k || k.split('.').some(p => ['__proto__','constructor','prototype'].includes(p)))) throw new Error('INVALID_TEACHING_CONDITION'); break;
    case 'TRANSFORMER_THERMAL': { const x = new TransformerThermal(m.profile,m.initialTemperatureC); x.advance(0,{...m.input,energized:false}); x.observe(m.sensor); break; }
    case 'THREE_PHASE': if (!['phaseV','lineV','currentA','neutralCurrentA'].includes(m.output) || (m.output !== 'neutralCurrentA' && ![0,1,2].includes(m.phase as number)) || new ThreePhaseTeachingModel(m.profile).solve({...m.input,measurementQuality:'VALID',sourceMappingVerified:true}).quality !== 'VALID' || (m.input.measurementQuality!==undefined && !['VALID','UNKNOWN','FAILED','STALE'].includes(m.input.measurementQuality)) || (m.input.sourceMappingVerified!==undefined && typeof m.input.sourceMappingVerified!=='boolean')) throw new Error('INVALID_THREE_PHASE_SETTING'); break;
    case 'CONNECTION_THERMAL': { const x = new ConnectionThermal(m.profile,m.initialTemperatureC); x.advance(0,m.input); if(typeof m.sensor.measurementConditionsValid !== 'boolean') throw new Error('INVALID_SENSOR'); x.observe(m.sensor.quality,m.sensor.biasC,m.sensor.measurementConditionsValid); break; }
    default: throw new Error('INVALID_TEACHING_MODEL');
  }
}
