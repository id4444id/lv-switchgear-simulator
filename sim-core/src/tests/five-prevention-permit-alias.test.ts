import { ConfigLoader } from '../config/ConfigLoader';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import type { Action, OperatorType, BreakerState } from '../types';

const pairs = [['OPEN','BREAKER_OPEN'],['CLOSE','BREAKER_CLOSE'],['RACK_IN','BREAKER_RACK_IN'],['RACK_OUT','BREAKER_RACK_OUT'],['RESET_TRIP','BREAKER_RESET'],['CHARGE','BREAKER_CHARGE']] as const;
function fixture(allowed: Action['type'] = 'BREAKER_OPEN', initial?: Partial<BreakerState>) {
  const bundle = structuredClone(new ConfigLoader('./config-data').loadBundle('DX08'));
  const scope = bundle.scenario.fivePrevention; if (!scope?.enabled) throw new Error('DX08 safety scope required');
  expect(scope.permitMode).toBe('STRICT');
  const ticket = bundle.fivePrevention!.tickets.find(t => t.id === scope.ticketId)!;
  const step = ticket.steps.find(s => s.id === 'WF1_VIRTUAL_TRUCK_ACTION_02')!;
  // Explicit fixture variants preserve the official DX08 target/role/region ticket constraints.
  step.allowedActions = [allowed];
  if (initial) Object.assign(bundle.scenario.initState.breakers!['1AA0'], initial);
  const clock = new ManualClock(), runner = new ScenarioRunner({ ...bundle, clock, mode: 'practice' });
  const run = (action: Action, operator: OperatorType = 'TRAINEE') => runner.dispatchInput({ kind: 'COMMAND', action }, operator);
  const must = (action: Action, operator: OperatorType = 'TRAINEE') => { const r = run(action, operator); if (!r.success) throw new Error(JSON.stringify({action,r})); return r; };
  const authorize = (permitId='alias-permit') => {
    must({type:'VERIFY_DEVICE',deviceId:'cabinet-cart'});
    must({type:'AUTHORIZE_OPERATION',permitId,ticketId:ticket.id,stepId:step.id,deviceId:'cabinet-cart'});
  };
  const permit = () => { const safety=runner.getState().safety; if (!safety?.enabled) throw new Error('safety'); return safety.permits['alias-permit']; };
  const reject = (action: Action, operator: OperatorType = 'TRAINEE') => {const before=runner.getState(),r=run(action,operator);expect(r.reasonCode).toBe('OPERATION_PERMIT_REQUIRED');expect(r.success).toBe(false);expect(runner.getState()).toEqual(before);return r;};
  return {bundle,runner,clock,run,must,authorize,permit,reject,ticket,step};
}

test('DX08 original strict BREAKER_OPEN ticket accepts panel OPEN, consumes once, duplicate command stays duplicate',()=>{
  const f=fixture(); try {
    f.reject({type:'OPEN',breakerId:'1AA0'});f.authorize();
    expect(f.permit().consumedByCommandId).toBeUndefined();
    const action:Action={type:'OPEN',breakerId:'1AA0',commandId:'panel-off'};
    f.must(action);expect(f.runner.getState().breakers['1AA0'].contact).toBe('OPEN');expect(f.permit().consumedByCommandId).toBe('panel-off');
    const before=f.runner.getState();expect(f.run(action).status).toBe('DUPLICATE');expect(f.runner.getState()).toEqual(before);expect(f.permit().consumedByCommandId).toBe('panel-off');
    f.reject({type:'BREAKER_OPEN',breakerId:'1AA0',commandId:'new-off'});
  }finally{f.runner.stop();}
});

test('alias matching preserves target, role, action and mechanical/protection reset separation',()=>{
  const f=fixture();try{
    f.authorize();f.reject({type:'OPEN',breakerId:'2AA0'});f.reject({type:'OPEN',breakerId:'1AA0'},'SCRIPT');
    f.reject({type:'CLOSE',breakerId:'1AA0'});f.reject({type:'RESET_TRIP',breakerId:'1AA0'});expect(f.permit().consumedByCommandId).toBeUndefined();
    f.must({type:'OPEN',breakerId:'1AA0',commandId:'correct-target'});expect(f.permit().consumedByCommandId).toBe('correct-target');
  }finally{f.runner.stop();}
  const mechanical=fixture('BREAKER_RESET',{contact:'OPEN',trip_state:'TRIPPED'});try{
    mechanical.authorize();mechanical.reject({type:'RESET_PROTECTION',breakerId:'1AA0'});mechanical.must({type:'RESET_TRIP',breakerId:'1AA0',commandId:'reset-mechanical'});expect(mechanical.permit().consumedByCommandId).toBe('reset-mechanical');
  }finally{mechanical.runner.stop();}
});

for(const [alias,canonical] of pairs)for(const legacy of [false,true]){
 test(`strict DX08 ${legacy?'alias':'canonical'} ticket: ${legacy?canonical:alias} is equivalent and consumed`,()=>{
  const initial:Partial<BreakerState>={contact:canonical==='BREAKER_OPEN'?'CLOSED':'OPEN',pos:canonical==='BREAKER_RACK_IN'?'TEST':'CONNECTED',spring_energy:canonical==='BREAKER_CLOSE'?'CHARGED':'DISCHARGED',trip_state:canonical==='BREAKER_RESET'?'TRIPPED':'NOT_TRIPPED'};
  const f=fixture(legacy?alias:canonical,initial);try{
   f.authorize();const type=legacy?canonical:alias;f.must({type,breakerId:'1AA0',commandId:'equivalent'});expect(f.permit().consumedByCommandId).toBe('equivalent');
  }finally{f.runner.stop();}
 });
}

test('expired alias permit does not grant a new action',()=>{
 const f=fixture();try{f.authorize();f.clock.advance(f.ticket.validForMs);f.reject({type:'OPEN',breakerId:'1AA0'});expect(f.permit().consumedByCommandId).toBeUndefined();}finally{f.runner.stop();}
});
test('region boundary changes invalidate alias permit even after electrical state returns',()=>{
 const f=fixture();try{f.authorize();f.must({type:'SOURCE_CHANGE',payload:{utilityA_ok:false}},'SYSTEM');f.must({type:'SOURCE_CHANGE',payload:{utilityA_ok:true}},'SYSTEM');f.reject({type:'OPEN',breakerId:'1AA0'});expect(f.permit().consumedByCommandId).toBeUndefined();}finally{f.runner.stop();}
});

test('protection-reset ticket cannot grant either mechanical reset spelling',()=>{
 const f=fixture('RESET_PROTECTION',{contact:'OPEN',trip_state:'NOT_TRIPPED',protection_indication:'TRIPPED'});try{
  f.authorize();f.reject({type:'RESET_TRIP',breakerId:'1AA0'});f.reject({type:'BREAKER_RESET',breakerId:'1AA0'});
  f.must({type:'RESET_PROTECTION',breakerId:'1AA0',commandId:'protection-only'});expect(f.permit().consumedByCommandId).toBe('protection-only');
 }finally{f.runner.stop();}
});

test('unknown ticket action remains invalid',()=>{
 expect(()=>fixture('UNKNOWN_BREAKER_ACTION' as Action['type'])).toThrow('未知或空动作');
});

test('alias ticket retains breaker target-type validation',()=>{
 const bundle=structuredClone(new ConfigLoader('./config-data').loadBundle('DX08'));
 const step=bundle.fivePrevention!.tickets.find(t=>t.id==='ticket-WF1_VIRTUAL_TRUCK')!.steps.find(s=>s.id==='WF1_VIRTUAL_TRUCK_ACTION_02')!;
 step.allowedActions=['OPEN'];step.targetObjectId='region-cart-work';
 expect(()=>new ScenarioRunner({...bundle,clock:new ManualClock()})).toThrow('目标类型不能执行 BREAKER_OPEN');
});

test('rack alias ticket retains profile capability validation',()=>{
 const bundle=structuredClone(new ConfigLoader('./config-data').loadBundle('DX08'));
 const definition=bundle.fivePrevention!,step=definition.tickets.find(t=>t.id==='ticket-WF1_VIRTUAL_TRUCK')!.steps.find(s=>s.id==='WF1_VIRTUAL_TRUCK_ACTION_02')!;
 step.allowedActions=['RACK_IN'];const device=definition.devices.find(d=>d.id==='cabinet-cart')!;
 definition.profiles.find(p=>p.id===device.profileId)!.capabilities.rackable=false;
 expect(()=>new ScenarioRunner({...bundle,clock:new ManualClock()})).toThrow('profile无 BREAKER_RACK_IN 能力');
});
