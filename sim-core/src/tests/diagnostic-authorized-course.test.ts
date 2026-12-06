import { ReplayEngine, replayInputFromSnapshot } from '../engine/ReplayEngine';
import { bundleProvider } from '../config/ConfigProvider';
import { ConfigLoader } from '../config/ConfigLoader';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
test('DX04 authorized demo completes repair and safe restoration through canonical inputs', () => {
 const bundle=new ConfigLoader('./config-data').loadBundle('DX04_AUTHORIZED'),clock=new ManualClock(),runner=new ScenarioRunner({...bundle,clock,mode:'demo'});
 try {
  runner.start();runner.dispatchInput({kind:'COURSE_CONTROL',control:'PLAY'});
  for(let i=0;i<5000&&!runner.course!.getView().complete&&!runner.course!.getView().failure;i++)clock.advance(100);
  if(!runner.course!.getView().complete)throw Error(JSON.stringify({course:runner.course!.getView(),recent:runner.getSessionEvents().slice(-8),log:runner.getOperationLog().slice(-3)}));
  const safety=runner.getState().safety;expect(safety?.enabled).toBe(true);
  if(safety?.enabled){expect(safety.compartments['compartment-cart']).toMatchObject({door:'CLOSED',locked:true,occupantIds:[]});expect(safety.earthingDevices['earthing-cart'].position).toBe('OPEN');expect(safety.incidents.filter(x=>x.status==='ACTIVE')).toEqual([]);}
  expect(runner.getState().breakers['1AA0'].contact).toBe('CLOSED');
  const diagnostic=runner.exportSession().diagnostic;
  expect(diagnostic?.maintenance['1AA0']).toMatchObject({kind:'REPAIR'});
  expect(diagnostic?.verifications?.['1AA0']).toMatchObject({endpoint:'DEVICE_READY',evidenceIds:['evidence:2']});
  if(safety?.enabled)expect(safety.permits['DX04_AUTHORIZED:maintenance-permit'].consumedByCommandId).toBeTruthy();
  const saved=runner.exportSession();
  const replay=new ReplayEngine(bundleProvider(bundle)).compareWithRecordedSession(replayInputFromSnapshot(bundle.scenario.id,saved));
  expect(replay.status).toBe('VERIFIED');
 } finally {runner.stop();}
});
