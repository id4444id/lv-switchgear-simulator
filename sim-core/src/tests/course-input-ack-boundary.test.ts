import {ConfigLoader} from '../config/ConfigLoader';
import {ScenarioRunner} from '../engine/ScenarioRunner';
import {ManualClock} from '../engine/SimulationClock';
const loader=new ConfigLoader('./config-data');
function fixture(){const b=loader.loadBundle('S1_T1_MAINT_TO_T2');b.scenario.objectives=[];b.scenario.scriptHints=[];b.scenario.scoring={...b.scenario.scoring,requiredObjectiveIds:[],requiredCheckIds:[]};b.scenario.procedure={steps:[]};b.scenario.course={version:1,id:'ACK_BOUNDARY',steps:[{id:'open1',title:'实际提交分闸',hint:'必须提交匹配输入',requiresStepIds:[],source:{kind:'teaching',reference:'test',note:'ack boundary'},instructions:[{id:'empty-until',input:{kind:'COMMAND',action:{type:'BREAKER_OPEN',breakerId:'1AA0'}},until:[]}]}]};const clock=new ManualClock(),r=new ScenarioRunner({...b,clock,mode:'practice'});r.start();return{b,r,clock};}
test('empty-until input waits through observation, unrelated commit and rejection, then acknowledges only actual matching committed alias',()=>{const f=fixture();try{
 for(let i=0;i<3;i++){f.r.course!.observe();f.clock.advance(500);}expect(f.r.course!.getView().complete).toBe(false);
 expect(f.r.dispatchInput({kind:'COMMAND',action:{type:'BREAKER_OPEN',breakerId:'2AA0'}},'TRAINEE')).toMatchObject({success:true});expect(f.r.course!.getView().complete).toBe(false);
 expect(f.r.dispatchInput({kind:'COMMAND',action:{type:'BREAKER_CLOSE',breakerId:'NO_SUCH_BREAKER'}},'TRAINEE')).toMatchObject({success:false});expect(f.r.course!.getView().complete).toBe(false);
 const saved=f.r.exportSession(),restored=new ScenarioRunner({...f.b,clock:new ManualClock(),mode:'practice'});try{restored.restoreSession(saved);expect(restored.course!.getView().complete).toBe(false);expect(restored.dispatchInput({kind:'COMMAND',action:{type:'OPEN',breakerId:'1AA0'}},'TRAINEE')).toMatchObject({success:true});expect(restored.course!.getView().complete).toBe(true);}finally{restored.stop();}
 expect(f.r.dispatchInput({kind:'COMMAND',action:{type:'BREAKER_OPEN',breakerId:'1AA0'}},'TRAINEE')).toMatchObject({success:true});expect(f.r.course!.getView().complete).toBe(true);
 }finally{f.r.stop();}});
