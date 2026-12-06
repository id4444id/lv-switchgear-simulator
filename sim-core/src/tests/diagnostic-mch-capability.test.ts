import { ConfigLoader } from '../config/ConfigLoader';
import { profilesForScenario, configDigest } from '../config/ConfigProvider';
import { virtualDiagnosticOverrideError } from '../config/virtualDiagnosticProfileOverrides';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
const loader=new ConfigLoader('./config-data');
function fixture(){const b=structuredClone(loader.loadBundle('DX03'));b.scenario.diagnostics!.virtualTeaching=true;b.scenario.diagnostics!.virtualDeviceOverrides=[{deviceId:'1AA0',attachments:[{id:'controlPower',installed:true,parameters:{powered:true}},{id:'chargeMotor',installed:true}],capabilities:{electricRecharge:true},parameters:{electricRechargeMs:500}}];return b;}
test('virtual MCH assembly clones source, keeps other attachments and changes digest; unknown/real/duplicate declarations rejected',()=>{
 const b=fixture(),before=structuredClone(b.deviceProfiles),instance=b.deviceProfiles!.instances.find(x=>x.id==='1AA0')!,profile=b.deviceProfiles!.behaviors.find(x=>x.id===instance.profileId)!;profile.attachments.push({id:'existing-other-attachment',installed:true});
 const source=structuredClone(b.deviceProfiles),assembled=profilesForScenario(b.scenario,b.deviceProfiles)!;expect(b.deviceProfiles).toEqual(source);const a=assembled.instances.find(x=>x.id==='1AA0')!;expect(a.overrides?.attachments?.map(x=>x.id)).toEqual(expect.arrayContaining(['existing-other-attachment','controlPower','chargeMotor']));expect(a.overrides?.capabilities?.electricRecharge).toBe(true);expect(configDigest({...b,deviceProfiles:assembled})).not.toBe(configDigest({...b,deviceProfiles:before}));
 const mutations:((f:ReturnType<typeof fixture>)=>void)[]=[
  f=>{const ov=f.scenario.diagnostics!.virtualDeviceOverrides![0];ov.attachments.push({...ov.attachments[0]});},
  f=>{(f.scenario.diagnostics!.virtualDeviceOverrides![0].capabilities as any).manualCharge=true;},
  f=>{f.scenario.diagnostics!.virtualDeviceOverrides![0].parameters!.electricRechargeMs=Infinity;},
  f=>{f.scenario.diagnostics!.virtualDeviceOverrides!.push(structuredClone(f.scenario.diagnostics!.virtualDeviceOverrides![0]));},
  f=>{f.scenario.diagnostics!.virtualTeaching=false;},
  f=>{const instance=f.deviceProfiles!.instances.find(x=>x.id==='1AA0')!;f.deviceProfiles!.behaviors.find(x=>x.id===instance.profileId)!.teaching=false;}
 ];for(const mutate of mutations){const f=fixture();mutate(f);expect(()=>profilesForScenario(f.scenario,f.deviceProfiles)).toThrow();}

 expect(virtualDiagnosticOverrideError({deviceId:'1AA0',attachments:[{id:'chargeMotor',installed:true}]})).toBeTruthy();
});
test('manual storage with real MCH channel fault preserves both independent causes; it never grants DEVICE_READY',()=>{
 const b=fixture();b.scenario.diagnostics!.initialFaults=[{deviceId:'1AA0',kind:'controlPower'},{deviceId:'1AA0',kind:'chargeMotor'}];b.scenario.initState.breakers!['1AA0']={contact:'OPEN',pos:'CONNECTED',spring_energy:'DISCHARGED',trip_state:'NOT_TRIPPED'};b.deviceProfiles=profilesForScenario(b.scenario,b.deviceProfiles);const clock=new ManualClock(),runner=new ScenarioRunner({...b,clock,mode:'practice'});runner.start();try{
 const charged=runner.dispatchInput({kind:'COMMAND',action:{type:'BREAKER_CHARGE',breakerId:'1AA0',source:'MANUAL'}},'TRAINEE');expect(charged.success).toBe(true);expect(runner.getState().breakers['1AA0'].spring_energy).toBe('CHARGED');expect(runner.exportSession().faults?.map(x=>x.faultId)).toEqual(expect.arrayContaining(['initial:1AA0:controlPower','initial:1AA0:chargeMotor']));
 const denied=runner.dispatchInput({kind:'DIAGNOSTIC',operation:'VERIFY',targetId:'1AA0',evidenceIds:[],endpoint:'DEVICE_READY'},'TRAINEE');expect(denied.success).toBe(false);expect(runner.getAssessmentResult().passed).toBe(false);
 }finally{runner.stop();}
});
