import { TeachingMeasurementRuntime } from '../engine/TeachingMeasurementRuntime';
import { validateTeachingMeasurementConfig } from '../config/teachingMeasurementValidation';
import type { TeachingMeasurementConfig } from '../types/TeachingMeasurements';
const provenance = 'VIRTUAL_TEACHING_SETTING' as const;
function fixture() {
  let time=0;
  const state={nodes:{n:{energized:true}},breakers:{q:{pos:'CLOSED'}}};
  const common={provenance,targetId:'asset',nodeId:'n'};
  const config:TeachingMeasurementConfig={version:1,scenes:[{sceneId:'S',models:[
    {...common,id:'trace',pointId:'voltage',kind:'TRACE',conditionKeys:['breakers.q.pos'],profile:{id:'t',sourceId:'record',provenance,pointId:'voltage',phase:'A',unit:'V',referenceV:230,conditionId:'baseline',startMs:0,endMs:3000,maxSamples:3,samples:[{timeMs:0,value:230,quality:'VALID'},{timeMs:1000,value:100,quality:'VALID'},{timeMs:2000,value:230,quality:'VALID'}]}},
    {...common,id:'transformer',pointId:'bulk',kind:'TRANSFORMER_THERMAL',initialTemperatureC:20,input:{ambientC:20,loadPu:1,fanRunning:false,ventilationFactor:1},sensor:{quality:'VALID',biasC:0},profile:{id:'th',sourceId:'thermal',provenance,ratedRiseC:50,timeConstantSeconds:10,fanCoolingFactor:2,maxLoadPu:2,ambientRangeC:[-20,50],fanOnC:60,alarmC:80,protectionC:100}},
    {...common,id:'phase',pointId:'phase',kind:'THREE_PHASE',output:'phaseV',phase:0,input:{conditionId:'normal',sourcePhaseV:[230,230,230],poleClosed:[true,true,true],loadResistanceOhm:[10,10,10],neutralResistanceOhm:0},profile:{id:'three',sourceId:'phase-source',provenance,topology:'IDEAL_SOURCE_RESISTIVE_STAR',earthing:'TN-S_TEACHING',phaseSequence:'ABC',conditionIds:['normal'],maxPhaseV:250,minResistanceOhm:1}},
    {...common,id:'connection',pointId:'local',kind:'CONNECTION_THERMAL',initialTemperatureC:20,input:{ambientC:20,bulkRiseC:0,currentA:10,contactResistanceOhm:0.1},sensor:{quality:'VALID',biasC:0,measurementConditionsValid:true},profile:{id:'conn',sourceId:'connection-source',provenance,thermalResistanceCPerW:1,timeConstantSeconds:1,maxCurrentA:100,maxContactResistanceOhm:1}}
  ]}]};
  const adapter={getState:()=>state,getSimTime:()=>time};
  const runtime=new TeachingMeasurementRuntime(config,'S',adapter);
  return {runtime,config,state,adapter,setTime:(n:number)=>{time=n;}};
}
test('paused clock, trace boundaries and histories never expose future samples',()=>{
  const f=fixture(); expect(f.runtime.read('voltage')?.value).toBe(230);
  expect(f.runtime.getHistory('voltage')).toHaveLength(1);
  f.setTime(1500);f.runtime.sync();
  expect(f.runtime.read('voltage')?.value).toBe(100);
  expect(f.runtime.getHistory('voltage').every(r=>r.simTime<=1500)).toBe(true);
  const temperature=f.runtime.read('bulk'); expect(f.runtime.read('bulk')).toEqual(temperature);
  f.setTime(3000); expect(f.runtime.read('voltage')?.quality).toBe('UNKNOWN');
  expect(f.runtime.getHistory('voltage').map(r=>r.simTime)).toEqual([0,1000,1500,2000,3000]);
});
test('all four assets remain independent and use engine node facts',()=>{
  const f=fixture();f.setTime(1000);
  const bulk=f.runtime.read('bulk')!.value as number, local=f.runtime.read('local')!.value as number;
  expect(bulk).toBeCloseTo(20+50*(1-Math.exp(-0.1)));expect(local).toBeCloseTo(20+10*(1-Math.exp(-1)));
  expect(f.runtime.read('phase')?.value).toBe(230);
  f.state.nodes.n.energized=false;f.runtime.sync();
  expect(f.runtime.read('phase')?.value).toBe(0);expect(f.runtime.read('voltage')?.quality).toBe('UNKNOWN');
  f.setTime(2000);expect(f.runtime.read('bulk')!.value).toBeLessThan(bulk);
});
test('changed engine condition invalidates trace regardless of client condition identity',()=>{
  const f=fixture(); f.runtime.read('voltage');f.state.breakers.q.pos='OPEN';
  expect(f.runtime.read('voltage')?.quality).toBe('UNKNOWN');
});
test('restore continuation matches uninterrupted evolution; malformed snapshots restore atomically',()=>{
  const f=fixture();f.setTime(1200);f.runtime.read('bulk');const snap=f.runtime.exportState();
  const restored=new TeachingMeasurementRuntime(f.config,'S',f.adapter);restored.restoreState(snap);
  f.setTime(2200);expect(restored.read('bulk')).toEqual(f.runtime.read('bulk'));
  const before=restored.exportState(); const invalid=JSON.parse(JSON.stringify(before));invalid.histories.bulk.push({...before.histories.bulk[0],simTime:99999});
  expect(()=>restored.restoreState(invalid)).toThrow();expect(restored.exportState()).toEqual(before);
  invalid.histories=before.histories;invalid.models.connection.trueTemperatureC=NaN;
  expect(()=>restored.restoreState(invalid)).toThrow();expect(restored.exportState()).toEqual(before);
});
test('configuration rejects duplicate bindings and non teaching provenance',()=>{
  const f=fixture();const c=JSON.parse(JSON.stringify(f.config));c.scenes[0].models[0].provenance='REAL';expect(()=>validateTeachingMeasurementConfig(c)).toThrow();
  c.scenes[0].models[0]=c.scenes[0].models[1];expect(()=>validateTeachingMeasurementConfig(c)).toThrow();
});

test('monitor peek and history do not commit time, thermal integration or trace events',()=>{
 const f=fixture(),before=f.runtime.exportState();f.setTime(1500);
 expect(f.runtime.peek('bulk')!.value).not.toBe(20);
 expect(f.runtime.peek('voltage')!.value).toBe(100);
 expect(f.runtime.getHistory('voltage')).toEqual(before.histories.voltage);
 f.setTime(0);expect(f.runtime.exportState()).toEqual(before);
});
test('arbitrary render frequency leaves final committed thermal state identical',()=>{
 const rendered=fixture(),direct=fixture();
 for(let ms=1;ms<1000;ms+=73){rendered.setTime(ms);rendered.runtime.peek('bulk');rendered.runtime.peek('local');rendered.runtime.getHistory('voltage');}
 rendered.setTime(1000);direct.setTime(1000);
 expect(rendered.runtime.exportState()).toEqual(direct.runtime.exportState());
});
test('optional topology validation rejects dangling node and device references',()=>{
 const f=fixture();const topology=require('../../config-data/topology.v2.json');
 expect(()=>validateTeachingMeasurementConfig(f.config,topology)).toThrow('INVALID_TEACHING_TOPOLOGY_BINDING');
 const config=JSON.parse(JSON.stringify(f.config));for(const m of config.scenes[0].models){m.targetId='1AA0';m.nodeId='BUS1';}
 expect(()=>validateTeachingMeasurementConfig(config,topology)).not.toThrow();
 config.scenes[0].models[0].nodeId='no-such-node';expect(()=>validateTeachingMeasurementConfig(config,topology)).toThrow();
});
test('same-tick A to B to A permanently invalidates fixed trace and survives restore',()=>{
 const f=fixture();const originalHistory=f.runtime.getHistory('voltage');
 f.state.breakers.q.pos='OPEN';f.runtime.sync();f.state.breakers.q.pos='CLOSED';f.runtime.sync();
 expect(f.runtime.peek('voltage')!.quality).toBe('UNKNOWN');
 expect(f.runtime.getHistory('voltage')).toEqual(originalHistory);
 const saved=f.runtime.exportState();const restored=new TeachingMeasurementRuntime(f.config,'S',f.adapter);restored.restoreState(saved);
 expect(restored.peek('voltage')!.quality).toBe('UNKNOWN');
 f.setTime(1000);restored.sync();expect(restored.read('voltage')!.quality).toBe('UNKNOWN');
 expect(restored.getHistory('voltage')[0]).toEqual(originalHistory[0]);
});
test('peek of changed condition does not permanently invalidate committed trace',()=>{
 const f=fixture();const before=f.runtime.exportState();
 f.state.breakers.q.pos='OPEN';expect(f.runtime.peek('voltage')!.quality).toBe('UNKNOWN');
 f.state.breakers.q.pos='CLOSED';expect(f.runtime.exportState()).toEqual(before);
 expect(f.runtime.peek('voltage')!.quality).toBe('VALID');
});
test('many unequal millisecond steps restore despite positive floating roundoff, but future time is rejected atomically',()=>{
 const f=fixture();let ms=0;
 for(let i=0;i<80;i++){ms+=7+(i*17)%113;f.setTime(ms);f.runtime.sync();}
 const saved=f.runtime.exportState();
 // This deterministic sequence reproduces the former browser restore failure.
 expect(saved.models.transformer.elapsedSeconds).toBeGreaterThan(saved.simTime/1000);
 const restored=new TeachingMeasurementRuntime(f.config,'S',f.adapter);
 expect(()=>restored.restoreState(saved)).not.toThrow();expect(restored.exportState()).toEqual(saved);
 f.setTime(ms+137);f.runtime.sync();restored.sync();expect(restored.exportState()).toEqual(f.runtime.exportState());
 const before=restored.exportState();
 for(const excess of [0.001,1]) {
  const invalid=structuredClone(before);invalid.models.transformer.elapsedSeconds=invalid.simTime/1000+excess;
  expect(()=>restored.restoreState(invalid)).toThrow('INVALID_TEACHING_MODEL_STATE');
  expect(restored.exportState()).toEqual(before);
 }
});
test('incomer isolation cools its asset even when transfer keeps bus energized, leaving other three regions unchanged',()=>{
 const config=require('../../config-data/teaching-measurements.json') as TeachingMeasurementConfig;
 const state={nodes:Object.fromEntries([1,2,3,4].map(i=>[`BUS${i}`,{energized:true,source:`T${i}`} ])),breakers:Object.fromEntries([1,2,3,4].map(i=>[`${i}AA0`,{contact:'CLOSED',pos:'CONNECTED'}]))};
 let time=0;const adapter={getState:()=>state,getSimTime:()=>time};
 const isolated=new TeachingMeasurementRuntime(config,'DX_MODEL_LAB',adapter),control=new TeachingMeasurementRuntime(config,'DX_MODEL_LAB',adapter);
 isolated.sync();state.breakers['1AA0'].contact='OPEN';state.nodes.BUS1.source='T2';isolated.sync();
 time=60000;isolated.sync();state.breakers['1AA0'].contact='CLOSED';control.sync();
 expect(isolated.exportState().models['virtual-transformer-1'].trueTemperatureC).toBeLessThan(control.exportState().models['virtual-transformer-1'].trueTemperatureC);
 expect(isolated.exportState().models['virtual-bus1-connection'].trueTemperatureC).toBeLessThan(control.exportState().models['virtual-bus1-connection'].trueTemperatureC);
 for(let i=2;i<=4;i++)expect(isolated.exportState().models[`virtual-transformer-${i}`]).toEqual(control.exportState().models[`virtual-transformer-${i}`]);
 state.breakers['1AA0'].contact='UNAVAILABLE';
 expect(isolated.peek('1AA0:teaching-temperature')!.quality).toBe('UNKNOWN');expect(isolated.peek('1AA0:teaching-temperature')!.value).toBeNull();
 expect(isolated.peek('1AA0:teaching-connection-temperature')!.quality).toBe('UNKNOWN');
});
test('energization isolation binding accepts breaker or switch and rejects unknown device and ATS',()=>{
 const f=fixture(),config=structuredClone(f.config),topology=require('../../config-data/topology.v2.json');
 for(const m of config.scenes[0].models){m.targetId='1AA0';m.nodeId='BUS1';}
 for(const id of ['1AA0','2AA5']) {config.scenes[0].models[1].energizationDeviceId=id;expect(()=>validateTeachingMeasurementConfig(config,topology)).not.toThrow();}
 for(const id of ['missing','3AA7','']) {config.scenes[0].models[1].energizationDeviceId=id;expect(()=>validateTeachingMeasurementConfig(config,topology)).toThrow('INVALID_TEACHING_ENERGIZATION_DEVICE');}
});

test('declared thermal controls preserve pre-action integration and replay selected input atomically',()=>{
 const f=fixture();const spec=f.config.scenes[0].models.find(x=>x.id==='transformer')!;
 spec.virtualSettings=[{id:'fan',label:'虚拟风机投入',input:{fanRunning:true}},{id:'unknown',label:'测温不可用',sensor:{quality:'UNKNOWN'}}];
 const runtime=new TeachingMeasurementRuntime(f.config,'S',f.adapter);
 f.setTime(1000);runtime.applyVirtualSetting('transformer','fan');
 expect(runtime.read('bulk')!.value).toBeCloseTo(20+50*(1-Math.exp(-0.1)));
 const snap=runtime.exportState();const restored=new TeachingMeasurementRuntime(f.config,'S',f.adapter);restored.restoreState(snap);
 f.setTime(5000);expect(restored.read('bulk')).toEqual(runtime.read('bulk'));
 const before=runtime.exportState();expect(()=>runtime.applyVirtualSetting('transformer','arbitrary')).toThrow();expect(runtime.exportState()).toEqual(before);
 runtime.applyVirtualSetting('transformer','unknown');expect(runtime.read('bulk')?.quality).toBe('UNKNOWN');
 const invalid=JSON.parse(JSON.stringify(before));invalid.selectedSettings={transformer:'arbitrary'};
 expect(()=>restored.restoreState(invalid)).toThrow();
});

test('teaching capacity denies formal reads before sync while preserving peek/export and unknown-point behavior',()=>{
 const f=fixture(),snapshot=f.runtime.exportState();snapshot.observationTimes={bulk:Array(12000).fill(0)};f.runtime.restoreState(snapshot);
 const before=f.runtime.exportState();expect(()=>f.runtime.read('bulk')).toThrow('TEACHING_HISTORY_CAPACITY');expect(f.runtime.exportState()).toEqual(before);
 expect(f.runtime.peek('bulk')?.quality).toBe('VALID');expect(f.runtime.read('unknown-point')).toBeUndefined();expect(f.runtime.exportState()).toEqual(before);
 expect(f.runtime.getModelFields('transformer')).toMatchObject({historyUsed:12000,historyLimit:12000});
});

test('thermal status separates declared demands from fan state, preserves unknown quality and survives restore without mutation',()=>{
 const f=fixture(),spec=f.config.scenes[0].models.find(s=>s.id==='transformer')!;spec.virtualSettings=[{id:'hot',label:'高温需求反证',input:{loadPu:2,fanRunning:false}},{id:'unknown',label:'传感器未知',sensor:{quality:'UNKNOWN'}}];
 const r=new TeachingMeasurementRuntime(f.config,'S',f.adapter);r.applyVirtualSetting('transformer','hot');f.setTime(100000);const before=r.exportState();
 expect(r.getModelStatus('transformer')).toMatchObject({quality:'VALID',alarm:true,fanDemand:true,protectionDemand:true,actualFanRunning:false,protectionTripFeedback:'NOT_MODELLED'});expect(r.exportState()).toEqual(before);
 const restored=new TeachingMeasurementRuntime(f.config,'S',f.adapter);restored.restoreState(before);expect(restored.getModelStatus('transformer')).toEqual(r.getModelStatus('transformer'));
 r.applyVirtualSetting('transformer','unknown');expect(r.getModelStatus('transformer')).toMatchObject({quality:'UNKNOWN',temperatureC:null,alarm:null,fanDemand:null,protectionDemand:null,actualFanRunning:false});
});
