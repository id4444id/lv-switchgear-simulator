import {ConfigLoader} from '../config/ConfigLoader';import {ScenarioRunner} from '../engine/ScenarioRunner';import {ManualClock} from '../engine/SimulationClock';import {conditionSatisfied} from '../engine/CourseRunner';
test('WF4 slow current-proof regression: expired entry denied without occupant, full new regional test permits entry',()=>{
 const b=new ConfigLoader('./config-data').loadBundle('WF4_BACKFEED'),clock=new ManualClock(),r=new ScenarioRunner({...b,clock,mode:'practice'});
 const runtime={getState:()=>r.getState(),getSafetyFields:(kind:Parameters<ScenarioRunner['getSafetyFields']>[0],id:string)=>r.getSafetyFields(kind,id,'TRAINEE'),getServiceFields:(id:string)=>{const s=r.services?.getViews().find(s=>s.branchId===id);return s?{...s}:undefined;},isCheckValid:(id:string)=>r.procedure?.isEvidenceValid(id)??false,dispatchInput:()=>({}),isComplete:()=>r.isComplete()};
 let tested=false;try{r.start();outer:for(const step of b.scenario.course!.steps)for(const instruction of step.instructions){if(instruction.input){const input=instruction.input;
 if(input.kind==='COMMAND'&&input.action.type==='COMPARTMENT_ENTER'&&input.action.compartmentId==='compartment-cart'){
  clock.advance(61001);expect(r.getSafetyFields('voltageTest','region-cart-work','TRAINEE')?.valid).toBe(false);
  const before=r.getState(),denied=r.dispatchInput(input,'TRAINEE');expect(denied.success).toBe(false);expect(r.getState().safety).toMatchObject({compartments:{'compartment-cart':{door:'OPEN',occupantIds:[]}}});expect(r.getState().breakers).toEqual(before.breakers);
  for(const renew of b.scenario.course!.steps.filter(s=>s.id.startsWith('WF4_BACKFEED:entry-retest:cart:')))for(const ins of renew.instructions)if(ins.input){const command=structuredClone(ins.input);if(command.kind==='COMMAND'&&command.action.type==='AUTHORIZE_OPERATION')command.action.permitId+=':slow-repeat';const result=r.dispatchInput(command,'TRAINEE');if(!('accepted'in result?result.accepted:result.success))throw Error(JSON.stringify({command,result}));for(let n=0;n<2000&&!ins.until.every(c=>conditionSatisfied(c,runtime));n++)clock.advance(100);expect(ins.until.every(c=>conditionSatisfied(c,runtime))).toBe(true);}
  expect(r.getSafetyFields('voltageTest','region-cart-work','TRAINEE')?.valid).toBe(true);const reauthorize=structuredClone(step.instructions[0].input!);if(reauthorize.kind!=='COMMAND'||reauthorize.action.type!=='AUTHORIZE_OPERATION')throw Error('entry authorization required');reauthorize.action.permitId+=':after-new-proof';expect(r.dispatchInput(reauthorize,'TRAINEE').success).toBe(true);expect(r.dispatchInput(input,'TRAINEE').success).toBe(true);expect(r.getState().safety).toMatchObject({compartments:{'compartment-cart':{occupantIds:['trainee']}}});tested=true;break outer;
 }
 const result=r.dispatchInput(input,'TRAINEE');if(!('accepted'in result?result.accepted:result.success))throw Error(JSON.stringify({step:step.id,result}));
 }for(let n=0;n<2000&&!instruction.until.every(c=>conditionSatisfied(c,runtime));n++)clock.advance(100);expect(instruction.until.every(c=>conditionSatisfied(c,runtime))).toBe(true);}
 expect(tested).toBe(true);
 }finally{r.stop();}
});
