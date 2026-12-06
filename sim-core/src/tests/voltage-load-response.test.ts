import { TeachingMeasurementRuntime } from '../engine/TeachingMeasurementRuntime';
import type { TeachingMeasurementConfig } from '../types/TeachingMeasurements';
function fixture(restart:'MANUAL'|'AUTOMATIC'='MANUAL') {
 let time=0; const state={nodes:{n:{energized:true}},condition:'base'};
 const config:TeachingMeasurementConfig={version:1,scenes:[{sceneId:'s',models:[{id:'trace',targetId:'load',pointId:'v',nodeId:'n',provenance:'VIRTUAL_TEACHING_SETTING',kind:'TRACE',conditionKeys:['condition'],loadResponse:{minimumPu:0.8,holdMs:200,restart},profile:{id:'p',sourceId:'virtual',provenance:'VIRTUAL_TEACHING_SETTING',pointId:'v',phase:'A',unit:'V',referenceV:100,conditionId:'base',startMs:0,endMs:1000,maxSamples:3,samples:[{timeMs:0,value:100,quality:'VALID'},{timeMs:100,value:50,quality:'VALID'},{timeMs:500,value:100,quality:'VALID'}]}}]}]};
 const adapter={getState:()=>state,getSimTime:()=>time}; const runtime=new TeachingMeasurementRuntime(config,'s',adapter);
 return {runtime,config,adapter,state,setTime:(t:number)=>time=t};
}
test('large and small steps produce same boundary and threshold history; manual restart stays pending',()=>{
 const a=fixture(),b=fixture();a.setTime(800);a.runtime.sync();for(const t of [50,100,150,300,500,600,800]){b.setTime(t);b.runtime.sync();}
 expect(a.runtime.exportState().loadResponses).toEqual(b.runtime.exportState().loadResponses);
 expect(a.runtime.getLoadResponseHistory('trace')).toEqual([{simTime:0,status:'HOLDING'},{simTime:300,status:'DROPPED'},{simTime:500,status:'PENDING_MANUAL_RESTART'}]);
 a.setTime(900);a.runtime.sync();expect(a.runtime.getLoadResponseHistory('trace').at(-1)?.status).toBe('PENDING_MANUAL_RESTART');
});
test('automatic recovery, trace end unknown, immutable peek and restore continuation',()=>{
 const a=fixture('AUTOMATIC');a.setTime(200);const snapshot=a.runtime.exportState();
 const restored=new TeachingMeasurementRuntime(a.config,'s',a.adapter);restored.restoreState(snapshot);
 a.setTime(800);a.runtime.peek('v');expect(a.runtime.getLoadResponseHistory('trace')).toEqual(snapshot.loadResponses!.trace.history);
 a.runtime.sync();restored.sync();expect(restored.exportState()).toEqual(a.runtime.exportState());
 expect(a.runtime.getLoadResponseHistory('trace').at(-1)?.status).toBe('HOLDING');a.setTime(1000);a.runtime.sync();expect(a.runtime.getLoadResponseHistory('trace').at(-1)?.status).toBe('UNKNOWN');
});
test('invalid condition, strict profile and malformed snapshot rejection',()=>{
 const a=fixture();a.state.condition='other';a.setTime(800);a.runtime.sync();expect(a.runtime.getLoadResponseHistory('trace').at(-1)?.status).toBe('UNKNOWN');
 const snap=a.runtime.exportState();snap.loadResponses!.trace.elapsedLowMs=-1;expect(()=>a.runtime.restoreState(snap)).toThrow();
 const m=a.config.scenes[0].models[0];if(m.kind==='TRACE')Object.assign(m.loadResponse!,{unexpected:true});expect(()=>new TeachingMeasurementRuntime(a.config,'s',a.adapter)).toThrow();
});
