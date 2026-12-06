import { ConfigLoader } from '../config/ConfigLoader';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
test('五防课程完成必须当前安全终态；完成后领用工具使runner/course/Assessment同步未完成',()=>{
 const loader=new ConfigLoader('./config-data'),bundle=loader.loadBundle('WF2_VIRTUAL_FIXED'),clock=new ManualClock(),runner=new ScenarioRunner({...bundle,clock,mode:'demo'});
 try{
  expect(runner.isComplete()).toBe(false);runner.start();runner.dispatchInput({kind:'COURSE_CONTROL',control:'PLAY'});
  for(let n=0;n<5000&&!runner.getCourseView()!.complete&&!runner.getCourseView()!.failure;n++)clock.advance(100);
  expect(runner.getCourseView()!.complete).toBe(true);expect(runner.isComplete()).toBe(true);expect(runner.getAssessmentResult().passed).toBe(true);
  const definition=runner.getSafetyDefinition()!,scope=bundle.scenario.fivePrevention;if(!scope?.enabled)throw new Error('scope');
  const step=definition.tickets.find(ticket=>ticket.id===scope.ticketId)!.steps.find(step=>step.deviceId==='cabinet-fixed'&&step.targetObjectId==='region-fixed-work'&&step.allowedActions.includes('VOLTAGE_TOOL_PRECHECK'))!;
  const authorize=runner.getSafetyActionOptions('cabinet-fixed','SCRIPT').find(option=>option.action.type==='AUTHORIZE_OPERATION'&&option.action.stepId===step.id);if(!authorize?.available)throw new Error(JSON.stringify(authorize));
  expect(runner.dispatchInput({kind:'COMMAND',action:authorize.action},'SCRIPT').success).toBe(true);
  expect(runner.dispatchInput({kind:'COMMAND',action:{type:'VOLTAGE_TOOL_PRECHECK',toolId:'voltage-tool-shared',regionId:'region-fixed-work'}},'SCRIPT').success).toBe(true);
  expect(runner.isComplete()).toBe(false);expect(runner.getCourseView()!.complete).toBe(false);expect(runner.getAssessmentResult().passed).toBe(false);expect(runner.getScore()).toBe(100);
  expect(runner.dispatchInput({kind:'COMMAND',action:{type:'VOLTAGE_TOOL_CANCEL',toolId:'voltage-tool-shared'}},'SCRIPT').success).toBe(true);
  expect(runner.isComplete()).toBe(true);expect(runner.getCourseView()!.complete).toBe(true);expect(runner.getAssessmentResult().passed).toBe(true);
 }finally{runner.stop();expect(clock.pendingCount()).toBe(0);}
});
