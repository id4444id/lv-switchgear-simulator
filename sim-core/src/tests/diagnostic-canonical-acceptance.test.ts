import {ConfigLoader} from '../config/ConfigLoader';
import {bundleProvider} from '../config/ConfigProvider';
import {ScenarioRunner} from '../engine/ScenarioRunner';
import {conditionSatisfied} from '../engine/CourseRunner';
import {ManualClock} from '../engine/SimulationClock';
import {ReplayEngine,replayInputFromSnapshot} from '../engine/ReplayEngine';

const families=[...Array.from({length:14},(_,index)=>`DX${String(index+1).padStart(2,'0')}`),...Array.from({length:4},(_,index)=>`CA${String(index+1).padStart(2,'0')}`)];
for(const id of families)for(const mode of ['demo','practice','exam'] as const)test(`${id} canonical ${mode}: authoritative completion, assessment, restore and replay`,()=>{
  const bundle=new ConfigLoader('./config-data').loadBundle(id),clock=new ManualClock();
  expect(bundle.scenario.modeOptions[mode]).toBe(true);expect(bundle.scenario.course!.steps.length).toBeGreaterThan(2);
  const runner=new ScenarioRunner({...bundle,clock,mode}),restored=new ScenarioRunner({...bundle,clock:new ManualClock(),mode});
  try {
    runner.start();
    if(mode==='demo') {
      runner.dispatchInput({kind:'COURSE_CONTROL',control:'PLAY'});
      for(let index=0;index<10000&&!runner.getCourseView()!.complete&&!runner.getCourseView()!.failure;index++)clock.advance(100);
    } else {
      for(const step of bundle.scenario.course!.steps)for(const instruction of step.instructions) {
        if(instruction.input){const result=runner.dispatchInput(instruction.input,'TRAINEE');if('success'in result&&!result.success&&result.status!=='COMMITTED')throw new Error(JSON.stringify({id,mode,step:step.id,input:instruction.input,result}));}
        const runtime={getState:()=>runner.getState(),getTeachingFields:(modelId:string)=>runner.getTeachingFields(modelId),getCaseFields:()=>({...runner.getCaseView()!.state}),getDiagnosticFields:(target:string)=>runner.getDiagnosticView(target)?.progress,getSafetyFields:(kind:Parameters<ScenarioRunner['getSafetyFields']>[0],target:string)=>runner.getSafetyFields(kind,target),getServiceFields:(target:string)=>{const service=runner.services?.getViews().find(service=>service.branchId===target);return service?{...service}:undefined;},isCheckValid:()=>true,dispatchInput:()=>({success:false}),isComplete:()=>runner.isComplete()};
        for(let tick=0;tick<1000&&!instruction.until.every(condition=>conditionSatisfied(condition,runtime));tick++)clock.advance(100);
        if(!instruction.until.every(condition=>conditionSatisfied(condition,runtime)))throw new Error(JSON.stringify({id,mode,step:step.id,waiting:instruction.until,course:runner.getCourseView()}));
        clock.advance(600);
      }
    }
    expect(runner.getCourseView()).toMatchObject({complete:true});expect(runner.isComplete()).toBe(true);
    const assessment=runner.getAssessmentResult();if(!assessment.passed)throw new Error(JSON.stringify({id,mode,assessment}));
    const snapshot=runner.exportSession();restored.restoreSession(snapshot);expect(restored.isComplete()).toBe(true);
    const replay=new ReplayEngine(bundleProvider(bundle)).compareWithRecordedSession(replayInputFromSnapshot(id,snapshot));
    if(replay.status!=='VERIFIED')throw new Error(JSON.stringify({id,mode,replay}));
  } finally {runner.stop();restored.stop();}
},120000);
