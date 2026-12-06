import { ConfigLoader } from '../config/ConfigLoader';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import { conditionSatisfied } from '../engine/CourseRunner';
import { ReplayEngine,replayInputFromSnapshot } from '../engine/ReplayEngine';
import { bundleProvider } from '../config/ConfigProvider';
const loader=new ConfigLoader('./config-data');
const scenarioIds=['WF1_VIRTUAL_TRUCK','WF2_VIRTUAL_FIXED','WF3_VIRTUAL_RING','WF4_BACKFEED'];
const cases=scenarioIds.flatMap(id=>(['demo','practice','exam']as const).map(mode=>[id,mode]as const));
test.each(cases)('%s %s完整配置和正式课程输入达成安全终态并原记录对账',(id,mode)=>{
  const bundle=loader.loadBundle(id),clock=new ManualClock(1234),runner=new ScenarioRunner({...bundle,clock,mode}),course=runner.course!;
  const conditionRuntime={getState:()=>runner.getState(),getSafetyFields:(kind:Parameters<ScenarioRunner['getSafetyFields']>[0],id:string)=>runner.getSafetyFields(kind,id,mode==='demo'?'SCRIPT':'TRAINEE'),getServiceFields:(id:string)=>{const view=runner.services?.getViews().find(view=>view.branchId===id);return view?{...view}:undefined;},isCheckValid:(id:string)=>runner.procedure?.isEvidenceValid(id)??false,dispatchInput:()=>({}),isComplete:()=>runner.isComplete()};
  try{
    runner.start();
    if(mode==='demo'){
      expect(runner.dispatchInput({kind:'COURSE_CONTROL',control:'PLAY'}).success).toBe(true);
      for(let n=0;n<5000&&!course.getView().complete&&!course.getView().failure;n++)clock.advance(100);
    }else{
      for(const step of bundle.scenario.course!.steps){
        course.observe();if(course.getView().completedStepIds.includes(step.id))continue;
        for(const instruction of step.instructions){
          if(instruction.input){const result=runner.dispatchInput(instruction.input,'TRAINEE');if(!('accepted'in result?result.accepted:result.success))throw new Error(JSON.stringify({id,mode,step:step.id,input:instruction.input,result}));}
          for(let n=0;n<2000&&!instruction.until.every(condition=>conditionSatisfied(condition,conditionRuntime));n++)clock.advance(100);
          if(!instruction.until.length||!instruction.until.every(condition=>conditionSatisfied(condition,conditionRuntime)))throw new Error(JSON.stringify({id,mode,step:step.id,instruction:instruction.id,until:instruction.until,view:course.getView(),lastLog:runner.getOperationLog().slice(-1)}));
          course.observe();
        }
      }
    }
    if(!course.getView().complete)throw new Error(JSON.stringify({id,mode,course:course.getView(),lastLog:runner.getOperationLog().slice(-1)}));
    expect(runner.getAssessmentResult().passed).toBe(true);expect(runner.getScore()).toBe(100);
    const safety=runner.getState().safety;if(!safety?.enabled)throw new Error('missing safety');
    expect(safety.pendingTasks).toEqual([]);expect(safety.incidents.filter(incident=>incident.status==='ACTIVE')).toEqual([]);
    for(const fact of Object.values(safety.earthingDevices)){expect(fact.position).toBe('OPEN');expect(fact.handle).toBe('STOWED');expect(fact.handleOwnerId).toBeNull();}
    for(const fact of Object.values(safety.portableEarths)){expect(fact.groundEnd).toBe('DISCONNECTED');expect(Object.values(fact.conductors).every(connection=>connection?.state==='DISCONNECTED')).toBe(true);expect(fact.ownerId).toBeNull();}
    for(const fact of Object.values(safety.compartments)){expect(fact.door).toBe('CLOSED');expect(fact.locked).toBe(true);expect(fact.occupantIds).toEqual([]);}
    for(const fact of Object.values(safety.voltageTools))expect(fact.ownerId).toBeNull();
    const comparison=new ReplayEngine(bundleProvider(bundle)).compareWithRecordedSession(replayInputFromSnapshot(id,runner.exportSession()));
    if(!comparison.verified)throw new Error(JSON.stringify({id,mode,status:comparison.status,reason:comparison.reason,difference:comparison.firstDifference}));expect(comparison.replay!.tasksRemaining).toBe(0);
  }finally{runner.stop();expect(clock.pendingCount()).toBe(0);}
});
