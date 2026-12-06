import * as fs from 'fs';
import * as path from 'path';
import {TeachingMeasurementRuntime} from '../engine/TeachingMeasurementRuntime';
import {validateTeachingMeasurementConfig} from '../config/teachingMeasurementValidation';
import type {TeachingMeasurementConfig} from '../types/TeachingMeasurements';
const dir=path.resolve(__dirname,'../../config-data');
const config=JSON.parse(fs.readFileSync(path.join(dir,'teaching-measurements.json'),'utf8')) as TeachingMeasurementConfig;
const dynamic=config.scenes.filter(s=>/^DX\d+_DYNAMIC_/.test(s.sceneId));
test('six dynamic courses each register two causes and normal/insufficient controls',()=>{
 validateTeachingMeasurementConfig(config);
 for(const id of ['DX09','DX10','DX11','DX12','DX13','DX14'])expect(dynamic.filter(s=>s.sceneId.startsWith(id+'_')).length).toBeGreaterThanOrEqual(4);
 for(const spec of dynamic){const scene=JSON.parse(fs.readFileSync(path.join(dir,'scenario_'+spec.sceneId+'.json'),'utf8'));expect(scene.course.steps.length).toBeGreaterThan(3);expect(scene.teachingMeasurements.enabled).toBe(true);expect(scene.course.steps.flatMap((s:any)=>s.instructions).some((i:any)=>i.input?.kind==='DIAGNOSTIC' && i.input.operation==='OBSERVE')).toBe(true);}
});
test.each(['DX12_DYNAMIC_HIGH_NEUTRAL','DX12_DYNAMIC_OPEN_NEUTRAL'])('%s repairs every declared phase and retains replay',sceneId=>{
 let now=0;const adapter={getSimTime:()=>now,getState:()=>({nodes:{BUS1:{energized:true,source:'UTILITY_A'}},breakers:{'1AA0':{contact:'CLOSED',pos:'CONNECTED'}}})};
 const r=new TeachingMeasurementRuntime(config,sceneId,adapter);const scene=dynamic.find(s=>s.sceneId===sceneId)!;
 expect(r.read('DX12:A')?.value).not.toBeCloseTo(230);
 for(const model of scene.models)r.applyVirtualSetting(model.id,'repaired');
 for(const phase of ['A','B','C'])expect(r.read('DX12:'+phase)?.value).toBeCloseTo(230);
 const state=r.exportState(),copy=new TeachingMeasurementRuntime(config,sceneId,adapter);copy.restoreState(state);now=5000;expect(copy.read('DX12:A')).toEqual(r.read('DX12:A'));
});
test.each(['DX13_DYNAMIC_OVERLOAD','DX13_DYNAMIC_FAN_FAILED'])('%s correct control yields delayed fresh cooling evidence',sceneId=>{
 let now=0;const adapter={getSimTime:()=>now,getState:()=>({nodes:{BUS1:{energized:true,source:'UTILITY_A'}},breakers:{'1AA0':{contact:'CLOSED',pos:'CONNECTED'}}})};
 const r=new TeachingMeasurementRuntime(config,sceneId,adapter);r.read('DX13:temperature');r.applyVirtualSetting('DX13-thermal','reduce-load');
 if(sceneId.includes('FAN_FAILED'))r.applyVirtualSetting('DX13-thermal','restore-cooling');
 expect(r.getModelFields('DX13-thermal').cooling).toBe(false);now=600000;r.read('DX13:temperature');expect(r.getModelFields('DX13-thermal').cooling).toBe(true);expect(r.getModelFields('DX13-thermal').withinTeachingRange).toBe(true);
});

test('virtual local controller fault cannot be cleared by voltage recovery or manual restart',()=>{
 let now=0;const adapter={getSimTime:()=>now,getState:()=>({nodes:{BUS1:{energized:true,source:'UTILITY_A'}},breakers:{'1AA0':{contact:'CLOSED',pos:'CONNECTED'}}})};
 const r=new TeachingMeasurementRuntime(config,'DX09_DYNAMIC_LOCAL_DEVICE',adapter);expect(r.read('DX09:voltage')?.value).toBe(230);expect(r.read('DX09:local-device-fault')?.value).toBe('ACTIVE');
 now=2000;expect(r.peekLoadResponse('DX09-voltage')?.status).toBe('DROPPED');expect(r.canManualRestart('DX09-voltage')).toBe(false);expect(r.getModelFields('DX09-voltage').withinTeachingRange).toBe(false);
 expect(()=>r.applyVirtualSetting('DX09-voltage','manual-restart')).toThrow('LOCAL_DEVICE_FAULT_PERSISTENT');expect(r.peekLoadResponse('DX09-voltage')?.status).toBe('DROPPED');
});
