import { CourseRunner, conditionSatisfied, CourseRuntime } from '../engine/CourseRunner';
import { ManualClock } from '../engine/SimulationClock';
import { safetyFixture } from './fixtures/fivePrevention';
import { validateCourseAndScoring } from '../config/validate';
import type { CourseDefinition } from '../types/CourseStep';
import type { Scenario } from '../types';
const definition: CourseDefinition = {version:1,id:'diagnostic',steps:[{id:'diagnose',title:'diagnose',hint:'collect evidence',requiresStepIds:[],source:{kind:'teaching',reference:'test',note:'test'},instructions:[{id:'conclude',until:[{target:'diagnostic',id:'1AA0',expect:{supportedDiagnosis:true,validEvidenceCount:2}}]}]}]};
test('insufficient evidence waits, supported conclusion advances through projected progress', () => {
  const f = safetyFixture(); let fields = {supportedDiagnosis:false,validEvidenceCount:1};
  const runtime: CourseRuntime = {getState:()=>f.state,getDiagnosticFields:()=>fields,isCheckValid:()=>false,isComplete:()=>true,dispatchInput:()=>{throw Error('practice cannot dispatch');}};
  const course = new CourseRunner(definition,'practice',new ManualClock(),runtime);
  course.start(); expect(course.getView().complete).toBe(false);
  fields = {supportedDiagnosis:true,validEvidenceCount:1}; course.observe(); expect(course.getView().complete).toBe(false);
  fields = {supportedDiagnosis:true,validEvidenceCount:3}; course.observe(); expect(course.getView().complete).toBe(true);
  course.destroy();
});
test('missing diagnostic projection denies even a false expectation', () => {
  const f = safetyFixture(), runtime: CourseRuntime = {getState:()=>f.state,isCheckValid:()=>false,isComplete:()=>true,dispatchInput:()=>({})};
  expect(conditionSatisfied({target:'diagnostic',id:'1AA0',expect:{verified:false}},runtime)).toBe(false);
});
test.each([{supportedDiagnosis:'true'},{maintenanceCompleted:1},{verified:null},{validEvidenceCount:-1},{validEvidenceCount:1.5},{endpoint:'READY'},{hiddenFault:true}])('rejects malformed diagnostic course expectation %p', expectation => {
  const f = safetyFixture();
  const scenario = {id:'test',scriptHints:[],objectives:[],course:{...definition,steps:[{...definition.steps[0],instructions:[{id:'bad',until:[{target:'diagnostic',id:'1AA0',expect:expectation}]}]}]}} as unknown as Scenario;
  const problems = validateCourseAndScoring(scenario,f.topology);
  expect(problems.some(problem=>problem.includes('.expect.'))).toBe(true);
});
test('accepts exact diagnostic fields and rejects unknown target', () => {
  const f = safetyFixture(), scenario = {id:'test',scriptHints:[],objectives:[],course:definition} as unknown as Scenario;
  expect(validateCourseAndScoring(scenario,f.topology)).toEqual([]);
  const bad = JSON.parse(JSON.stringify(scenario)); bad.course.steps[0].instructions[0].until[0].id = 'unknown';
  expect(validateCourseAndScoring(bad,f.topology).some(problem=>problem.includes('未知诊断设备'))).toBe(true);
});
test('demo dispatches canonical diagnostic input and still waits for supported progress', () => {
  const f = safetyFixture(), clock = new ManualClock(); let supported = false;
  const input = {kind:'DIAGNOSTIC',operation:'SUBMIT',submission:{targetId:'1AA0',causeCategory:'controlPower',conclusion:'DEVICE_FAULT',evidenceIds:['e1'],counterEvidenceIds:[],missingInformation:[],recommendation:'repair',scope:'teaching'}} as const;
  const courseDefinition: CourseDefinition = JSON.parse(JSON.stringify(definition));
  courseDefinition.steps[0].instructions[0].input = JSON.parse(JSON.stringify(input));
  const dispatch = jest.fn(() => ({success:true}));
  const course = new CourseRunner(courseDefinition,'demo',clock,{getState:()=>f.state,getDiagnosticFields:()=>({supportedDiagnosis:supported,validEvidenceCount:2}),isCheckValid:()=>false,isComplete:()=>true,dispatchInput:dispatch});
  course.play(); clock.advance(500);
  expect(dispatch).toHaveBeenCalledWith(input,'SCRIPT');
  expect(course.getView().complete).toBe(false);
  clock.advance(1000); expect(dispatch).toHaveBeenCalledTimes(1);
  supported = true; course.observe(); expect(course.getView().complete).toBe(true);
  course.destroy();
});
