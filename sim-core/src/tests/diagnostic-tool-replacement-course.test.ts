import { ConfigLoader } from '../config/ConfigLoader';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import { conditionSatisfied } from '../engine/CourseRunner';
import { ReplayEngine, replayInputFromSnapshot } from '../engine/ReplayEngine';
import { bundleProvider } from '../config/ConfigProvider';
import { deriveDiagnosticAssessment, type DiagnosticAssessmentResult } from '../engine/DiagnosticAssessment';
import type { Action } from '../types';
function fixture(mode:'demo'|'practice'|'exam'='practice') {
 const bundle=new ConfigLoader('./config-data').loadBundle('DX08_REPLACE_TOOL'),clock=new ManualClock(),r=new ScenarioRunner({...bundle,clock,mode});r.start();
 const runtime={getState:()=>r.getState(),getSafetyFields:(kind:Parameters<ScenarioRunner['getSafetyFields']>[0],id:string)=>r.getSafetyFields(kind,id,mode==='demo'?'SCRIPT':'TRAINEE'),isCheckValid:()=>false,dispatchInput:()=>({}),isComplete:()=>r.isComplete()};
 const cmd=(action:Action,operator:'SYSTEM'|'TRAINEE'='TRAINEE')=>r.dispatchInput({kind:'COMMAND',action},operator);
 function steps(from:number,to:number){for(const step of bundle.scenario.course!.steps.slice(from-1,to))for(const i of step.instructions){if(i.input){const result=r.dispatchInput(i.input);if(!('accepted'in result?result.accepted:result.success))throw Error(JSON.stringify({step:step.id,result}));}for(let n=0;n<2000&&!i.until.every(c=>conditionSatisfied(c,runtime));n++)clock.advance(100);expect(i.until.every(c=>conditionSatisfied(c,runtime))).toBe(true);r.course!.observe();}}
 let serial=0;function auth(n:number,action:Action){expect(cmd({type:'AUTHORIZE_OPERATION',permitId:`retest-${++serial}`,ticketId:'ticket-WF1_VIRTUAL_TRUCK',stepId:`WF1_VIRTUAL_TRUCK_ACTION_${String(n).padStart(2,'0')}`,deviceId:'cabinet-cart'}).success).toBe(true);return cmd(action);}
 const pre=()=>auth(8,{type:'VOLTAGE_TOOL_PRECHECK',toolId:'voltage-tool-shared',regionId:'region-cart-work'});
 const phase=(p:'L1'|'L2'|'L3')=>{const result=auth(p==='L1'?9:p==='L2'?10:11,{type:'VOLTAGE_TEST',toolId:'voltage-tool-shared',pointId:'test-point-cart',phase:p});clock.advance(500);return result;};
 const post=()=>auth(12,{type:'VOLTAGE_TOOL_POSTCHECK',toolId:'voltage-tool-shared',regionId:'region-cart-work'});
 const valid=()=>r.getSafetyFields('voltageTest','region-cart-work')!.valid;
 function full(){expect(pre().success).toBe(true);for(const p of ['L1','L2','L3']as const)expect(phase(p).success).toBe(true);expect(post().success).toBe(true);}
 function replay(){const saved=r.exportSession(),restored=new ScenarioRunner({...bundle,clock:new ManualClock(),mode});restored.restoreSession(saved);expect(restored.getState().safety).toEqual(r.getState().safety);expect(restored.course!.getView().complete).toBe(r.course!.getView().complete);restored.stop();const result=new ReplayEngine(bundleProvider(bundle)).compareWithRecordedSession(replayInputFromSnapshot('DX08_REPLACE_TOOL',saved));if(!result.verified)throw Error(JSON.stringify({reason:result.reason,difference:result.firstDifference}));}
 return {bundle,clock,r,cmd,auth,steps,pre,phase,post,valid,full,replay,stop:()=>{r.stop();expect(clock.pendingCount()).toBe(0);}};
}

test('正式STRICT工具更换课程：缺授权原子拒绝、动作菜单、全程恢复重放',()=>{const f=fixture();try{
 f.steps(1,7);
 const action:Action={type:'VOLTAGE_TOOL_REPLACE',toolId:'voltage-tool-shared',replacementToolId:'voltage-tool-spare',regionId:'region-cart-work'};

 expect(f.r.getSafetyActionOptions('cabinet-cart').some(option=>option.action.type==='VOLTAGE_TOOL_REPLACE' && !option.available)).toBe(true);
 const authorize=f.bundle.scenario.course!.steps[7].instructions[0].input!;expect(f.cmd((authorize as {action:Action}).action).success).toBe(true);
 expect(f.r.getSafetyActionOptions('cabinet-cart').some(option=>option.action.type==='VOLTAGE_TOOL_REPLACE' && option.available)).toBe(true);
 expect(f.cmd(action).success).toBe(true); f.r.course!.observe();expect(f.r.getSafetyFields('tool','voltage-tool-shared')!.replacedByToolId).toBe('voltage-tool-spare');
 f.replay();f.steps(9,30);expect(f.r.isComplete()).toBe(true);if(!f.r.getAssessmentResult().passed)throw Error(JSON.stringify(f.r.getAssessmentResult()));f.replay();
 }finally{f.stop();}});

test('STRICT未经授权工具更换原子拒绝',()=>{const f=fixture();try{f.steps(1,7);const before=f.r.getState();expect(f.cmd({type:'VOLTAGE_TOOL_REPLACE',toolId:'voltage-tool-shared',replacementToolId:'voltage-tool-spare',regionId:'region-cart-work'}).success).toBe(false);expect(f.r.getState()).toEqual(before);}finally{f.stop();}});

test('工具课真实完成快照：后检提交、学员更换与当前安全事实均不可由完成标志替代',()=>{const f=fixture();try{
 f.steps(1,30);const snapshot=f.r.exportSession(),legacy=f.r.getAssessmentResult();
 const grade=(s:typeof snapshot)=>deriveDiagnosticAssessment(s,f.bundle.scenario,{...legacy,passed:true,failureReasons:[],penaltyTrail:[]},true) as DiagnosticAssessmentResult;
 expect(grade(snapshot)).toMatchObject({score:100,passed:true,diagnosticProfile:'SAFETY_PROCESS'});
 expect(grade(snapshot).breakdown.localization.applicable).toBe(false);
 const noPost=structuredClone(snapshot);noPost.events=noPost.events?.filter(e=>!(e.event.kind==='COMMAND'&&e.event.action.type==='VOLTAGE_TOOL_POSTCHECK'));expect(grade(noPost).passed).toBe(false);
 const teacher=structuredClone(snapshot);for(const e of teacher.events??[])if(e.event.kind==='COMMAND'&&e.event.action.type==='VOLTAGE_TOOL_REPLACE')e.operator='SYSTEM';expect(grade(teacher).missing).toContain('LEARNER_TOOL_DISPOSITION');
 const badLink=structuredClone(snapshot);if(badLink.state.safety?.enabled)badLink.state.safety.voltageTools['voltage-tool-shared'].replacedByToolId='wrong';expect(grade(badLink).passed).toBe(false);
 const open=structuredClone(snapshot);if(open.state.safety?.enabled)Object.values(open.state.safety.compartments)[0].locked=false;expect(grade(open).missing).toContain('CURRENT_PHYSICAL_SAFETY_TERMINAL');
 }finally{f.stop();}});

test('正式工具更换考核全程学员输入可通过SAFETY_PROCESS',()=>{const f=fixture('exam');try{f.steps(1,30);expect(f.r.getAssessmentResult()).toMatchObject({passed:true,examinationPassed:true,diagnosticProfile:'SAFETY_PROCESS',score:100});}finally{f.stop();}});
