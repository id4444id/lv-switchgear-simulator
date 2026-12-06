import { projectSafetyDiagnosticMeasurement as project, SafetyDiagnosticProjection } from '../engine/SafetyDiagnosticMeasurement';
import type { MeasurementPointDefinition } from '../types/Diagnostics';
const point: MeasurementPointDefinition = { id:'p', targetId:'r', field:'voltage-test-status', safetyToolId:'t', safetyRegionId:'r', checkItems:['check'], unit:null, sourceId:'s', capability:'SUPPORTED', dependencyKeys:[] };
const request = { pointId:'p', targetId:'r', checkItem:'check' };
const facts: SafetyDiagnosticProjection = { toolId:'t',regionId:'r',actorId:'a',scopeValid:true,toolCondition:'SERVICEABLE' };
it('requires authoritative evidence and binding', () => {
 expect(project(point,request,facts)).toMatchObject({quality:'UNKNOWN',value:null});
 expect(project(point,request,{...facts,validVoltageEvidence:true})).toMatchObject({quality:'VALID',value:'DEAD_VERIFIED'});
 expect(project(point,request,{...facts,scopeValid:false,validVoltageEvidence:true})).toMatchObject({quality:'UNKNOWN',value:null});
 expect(project(point,request,{...facts,toolId:'wrong',validVoltageEvidence:true})).toMatchObject({quality:'UNKNOWN',value:null});
});
it('separates tool condition from voltage evidence', () => {
 expect(project({...point,field:'voltage-tool-condition'},request,{...facts,toolCondition:'FAULTED'})).toMatchObject({quality:'VALID',value:'FAULTED'});
 expect(project(point,request,{...facts,toolCondition:'FAULTED'})).toMatchObject({quality:'FAILED',value:null});
 expect(project(point,request,{...facts,status:'STALE'})).toMatchObject({quality:'STALE',value:null});
 expect(project(point,request,{...facts,status:'LIVE',indication:'LIVE'})).toMatchObject({quality:'VALID',value:'LIVE'});
});

import { validateDiagnosticSnapshot } from '../engine/diagnosticSessionCodec';
import { DeviceDiagnosticRuntime } from '../engine/DeviceDiagnosticRuntime';
import { FaultEngine } from '../engine/FaultEngine';
import { ManualClock } from '../engine/SimulationClock';
import type { GlobalState } from '../types';
import type { DiagnosticConfig } from '../config/diagnosticValidation';
it('keeps actor revisions stable, tracks absent authors, and atomically rejects bad snapshots', () => {
 let actorId = 'a', status = 'DEAD', revision = 0;
 const runtime = new DeviceDiagnosticRuntime(new FaultEngine(new ManualClock()), {
  getState: () => ({breakers:{}} as GlobalState),
  getContext: () => ({sessionId:'s',epoch:1,simTime:1,actorId,configDigest:'c',dependencies:{}}),
  getMaintenanceConditions: () => ({role:'LEARNER',conditions:{}}),
  getSafetyDiagnosticFingerprint: (_point, actor) => [actor,status,revision],
  getSafetyObservation: (p,r) => project(p,r,{...facts,actorId,status,validVoltageEvidence:status==='DEAD'}),
 }, {measurement:{points:[point]},catalog:{diagnosisRules:[],maintenanceDefinitions:[]}} as unknown as DiagnosticConfig);
 const key = 'safety-diagnostic:p';
 const first = runtime.observe(request);
 const original = first.observation.dependencies[key];
 actorId='b'; runtime.refreshFacts();
 expect(runtime.getView('r').evidence.find(e=>e.id===first.evidence.id)?.usable).toBe(false);
 actorId='a'; runtime.refreshFacts();
 expect(runtime.getView('r').evidence.find(e=>e.id===first.evidence.id)?.usable).toBe(true);
 expect(runtime.observe(request).observation.dependencies[key]).toBe(original);
 actorId='b'; status='FAILED'; revision++; runtime.refreshFacts();
 const failed=runtime.observe(request); expect(failed.observation.quality).toBe('FAILED');
 expect(runtime.getView('r').evidence.find(e=>e.id===failed.evidence.id)?.usable).toBe(false);
 status='STALE'; revision++; runtime.refreshFacts();
 const stale=runtime.observe(request); expect(stale.observation.quality).toBe('STALE');
 expect(runtime.getView('r').evidence.find(e=>e.id===stale.evidence.id)?.usable).toBe(false);
 status='DEAD'; revision++; runtime.refreshFacts(); actorId='a';
 expect(runtime.observe(request).observation.dependencies[key]).toBeGreaterThan(original);
 expect(runtime.getView('r').evidence.find(e=>e.id===first.evidence.id)?.usable).toBe(false);
 const snapshot=runtime.exportState(); runtime.restoreState(snapshot); expect(runtime.exportState()).toEqual(snapshot);
 const mutations = [
  (x: typeof snapshot) => { x.deviceFacts[key].revision = 0; },
  (x: typeof snapshot) => { x.deviceFacts[`${key}:actor:b`].revision = x.deviceFacts[`${key}:actor:a`].revision; },
  (x: typeof snapshot) => { delete x.deviceFacts[key]; },
  (x: typeof snapshot) => { const f=JSON.parse(x.deviceFacts[`${key}:actor:a`].fingerprint); f[1]='wrong'; x.deviceFacts[`${key}:actor:a`].fingerprint=JSON.stringify(f); },
  (x: typeof snapshot) => { const f=JSON.parse(x.deviceFacts[`${key}:actor:a`].fingerprint); f[0].id='wrong'; x.deviceFacts[`${key}:actor:a`].fingerprint=JSON.stringify(f); },
  (x: typeof snapshot) => { x.deviceFacts[key].fingerprint=JSON.stringify(['wrong-counter']); },
 ];
 for (const mutate of mutations) {
  const malformed=structuredClone(snapshot); mutate(malformed);
  let committed=false;
  expect(()=>{ validateDiagnosticSnapshot(malformed); committed=true; }).toThrow();
  expect(committed).toBe(false);
  expect(()=>runtime.restoreState(malformed)).toThrow();
  expect(runtime.exportState()).toEqual(snapshot);
 }
 const bad=structuredClone(snapshot); bad.deviceFacts[key].revision=-1;
 expect(()=>runtime.restoreState(bad)).toThrow(); expect(runtime.exportState()).toEqual(snapshot);
});
