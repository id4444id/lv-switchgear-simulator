import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import { ReplayEngine, replayInputFromSnapshot } from '../engine/ReplayEngine';
import { bundleProvider } from '../config/ConfigProvider';
test.each(['DX03','DX03_RESET'])('%s真实操作课程、新证据复核与恢复重放', (id) => {
 const bundle = new ConfigLoader('./config-data').loadBundle(id);
 const r = new ScenarioRunner({...bundle, clock:new ManualClock(), mode:'practice'});
 r.start(); expect(r.isComplete()).toBe(false);
 for(const step of bundle.scenario.course!.steps) for(const i of step.instructions) if(i.input) expect((r.dispatchInput(i.input) as {success:boolean}).success).toBe(true);
 expect(r.isComplete()).toBe(true); expect(r.getAssessmentResult().passed).toBe(true); expect(r.course!.getView().complete).toBe(true);
 const saved=r.exportSession();
 const restored=new ScenarioRunner({...bundle,clock:new ManualClock(),mode:'practice'});
 restored.restoreSession(saved); expect(restored.exportSession().diagnostic).toEqual(saved.diagnostic);
 expect(new ReplayEngine(bundleProvider(bundle)).compareWithRecordedSession(replayInputFromSnapshot(bundle.scenario.id,saved)).status).toBe('VERIFIED');
 r.stop();restored.stop();
});

test.each(['DX03','DX03_RESET'])('%s demo真实PLAY完成', id => {
 const bundle=new ConfigLoader('./config-data').loadBundle(id), clock=new ManualClock();
 const r=new ScenarioRunner({...bundle,clock,mode:'demo'});r.start();r.dispatchInput({kind:'COURSE_CONTROL',control:'PLAY'});
 for(let n=0;n<1000&&!r.course!.getView().complete&&!r.course!.getView().failure;n++)clock.advance(100);
 expect(r.course!.getView().complete).toBe(true);expect(r.isComplete()).toBe(true);expect(r.getAssessmentResult().passed).toBe(true);r.stop();
});

test.each(['LOTO','TEST','protection'])('真实公开输入受限对照 %s', condition => {
 const bundle=new ConfigLoader('./config-data').loadBundle('DX03_RESET');
 const initial=bundle.scenario.initState!.breakers!['1AA0'];
 initial.trip_state='NOT_TRIPPED';
 if(condition==='LOTO')initial.tag_LOTO='ON';
 if(condition==='TEST')initial.pos='TEST';
 if(condition==='protection')bundle.scenario.diagnostics!.initialFaults=[{deviceId:'1AA0',kind:'protection'}];
 const r=new ScenarioRunner({...bundle,clock:new ManualClock(),mode:'practice'});r.start();
 const before=r.getState().breakers['1AA0'];
 const result=r.dispatchInput({kind:'COMMAND',action:{type:'BREAKER_CLOSE',breakerId:'1AA0'}}) as {success:boolean};
 expect(result.success).toBe(false);expect(r.getState().breakers['1AA0'].contact).toBe(before.contact);
 if(condition==='protection'){
  r.dispatchInput({kind:'COMMAND',action:{type:'BREAKER_RESET',breakerId:'1AA0'}});
  expect(r.faults!.hasActiveTarget('1AA0','deviceState')).toBe(true);
 }
 expect(r.isComplete()).toBe(false);r.stop();
});
