import { ConfigLoader } from '../config/ConfigLoader';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import { ReplayEngine, replayInputFromSnapshot } from '../engine/ReplayEngine';
import { bundleProvider } from '../config/ConfigProvider';

function demo(id: string) {
  const bundle = new ConfigLoader('./config-data').loadBundle(id), clock = new ManualClock();
  const runner = new ScenarioRunner({ ...bundle, clock, mode: 'demo' });
  runner.start();
  return { bundle, runner, clock, play: () => {
    runner.dispatchInput({ kind: 'COURSE_CONTROL', control: 'PLAY' });
    for (let i = 0; i < 600 && !runner.course!.getView().complete && !runner.course!.getView().failure; i++) clock.advance(100);
    if (!runner.course!.getView().complete) throw Error(JSON.stringify({ course: runner.course!.getView(), recent: runner.getSessionEvents().slice(-8), log: runner.getOperationLog().slice(-3), diagnostic: runner.exportSession().diagnostic }));
  } };
}

test('DX02真实服务恢复课程不走维修且必须实际服务动作后新证据验收', () => {
  const f = demo('DX02_SERVICE_RECOVERY');
  try {
    expect(f.bundle.scenario.modeOptions?.exam).toBe(true);
    expect(f.runner.isComplete()).toBe(false);
    expect(f.runner.getAssessmentResult().passed).toBe(false);
    f.play();
    expect(f.runner.isComplete()).toBe(true);
    expect(f.runner.getAssessmentResult().passed).toBe(true);
    const saved = f.runner.exportSession();
    expect(saved.diagnostic?.maintenance['1AA0'].kind).toBe('SERVICE_RESTART');
    expect(saved.diagnostic?.verifications?.['1AA0']).toMatchObject({ endpoint: 'SERVICE_RESTORED', evidenceIds: ['evidence:2'] });
    expect(saved.diagnostic?.diagnostic.evidence.map(item => item.observation.value)).toEqual(['PENDING_RECOVERY', 'AVAILABLE']);
    expect(f.runner.services!.getViews().find(item => item.branchId === 'BR_ELEV_1')?.status).toBe('AVAILABLE');
    const replay = new ReplayEngine(bundleProvider(f.bundle)).compareWithRecordedSession(replayInputFromSnapshot(f.bundle.scenario.id, saved));
    if (replay.status !== 'VERIFIED') throw Error(JSON.stringify(replay));
    expect(replay.status).toBe('VERIFIED');
    const missingEndpoint = structuredClone(saved);
    delete missingEndpoint.diagnostic!.verifications!['1AA0'];
    f.runner.restoreSession(missingEndpoint);
    expect(f.runner.isComplete()).toBe(false);
    expect(f.runner.getAssessmentResult().passed).toBe(false);
  } finally { f.runner.stop(); }
});

test('DX05安全交接课程保留保护根因与接地隔离并且不送电', () => {
  const f = demo('DX05_SAFE_HANDOFF');
  try {
    expect(f.bundle.scenario.modeOptions?.exam).toBe(true);
    expect(f.runner.getState().breakers['1AA0']).toMatchObject({ contact: 'OPEN', trip_state: 'TRIPPED' });
    expect(f.runner.isComplete()).toBe(false);
    expect(f.runner.getAssessmentResult().passed).toBe(false);
    f.play();
    expect(f.runner.isComplete()).toBe(true);
    expect(f.runner.getAssessmentResult().passed).toBe(true);
    const state = f.runner.getState(), saved = f.runner.exportSession();
    expect(state.breakers['1AA0']).toMatchObject({ contact: 'OPEN', trip_state: 'TRIPPED' });
    const safety = state.safety;
    expect(safety?.enabled).toBe(true);
    if (safety?.enabled) {
      expect(safety.isolationDevices['isolation-cart'].position).toBe('OPEN');
      expect(safety.earthingDevices['earthing-cart'].position).toBe('CLOSED');
      expect(safety.compartments['compartment-cart']).toMatchObject({ door: 'CLOSED', locked: true, occupantIds: [] });
      expect(safety.permits['DX05_SAFE_HANDOFF:handoff-permit'].consumedByCommandId).toBeTruthy();
    }
    f.runner.dispatchInput({ kind: 'DIAGNOSTIC', operation: 'OBSERVE', request: { targetId: '1AA0', pointId: '1AA0:protection', checkItem: 'protection' } }, 'TRAINEE');
    expect(f.runner.isComplete()).toBe(true);
    expect(f.runner.getAssessmentResult().passed).toBe(true);
    expect(saved.faults?.some(item => item.faultId === 'initial:1AA0:protection')).toBe(true);
    expect(saved.diagnostic?.maintenance['1AA0'].kind).toBe('HANDOFF');
    expect(saved.diagnostic?.verifications?.['1AA0']).toMatchObject({ endpoint: 'SAFE_HANDOFF', evidenceIds: ['evidence:2'] });
    expect(saved.diagnostic?.diagnostic.evidence.map(item => item.observation.value)).toEqual(['PERSISTENT_CONDITION', 'PERSISTENT_CONDITION']);
    const replay = new ReplayEngine(bundleProvider(f.bundle)).compareWithRecordedSession(replayInputFromSnapshot(f.bundle.scenario.id, saved));
    if (replay.status !== 'VERIFIED') throw Error(JSON.stringify(replay));
    expect(replay.status).toBe('VERIFIED');
    const missingEndpoint = structuredClone(saved);
    delete missingEndpoint.diagnostic!.verifications!['1AA0'];
    f.runner.restoreSession(missingEndpoint);
    expect(f.runner.isComplete()).toBe(false);
    expect(f.runner.getAssessmentResult().passed).toBe(false);
  } finally { f.runner.stop(); }
});

test('未来处置或判断时间的诊断档在替换会话之前被拒绝',()=>{
 const f=demo('DX02_SERVICE_RECOVERY');try {f.play();const before=f.runner.exportSession();
 const futureAction=structuredClone(before);futureAction.diagnostic!.maintenance['1AA0'].simTime=before.simNow+1;futureAction.diagnostic!.verifications={};
 expect(()=>f.runner.restoreSession(futureAction)).toThrow();expect(f.runner.exportSession()).toEqual(before);
 const futureDiagnosis=structuredClone(before);futureDiagnosis.diagnostic!.maintenance={};futureDiagnosis.diagnostic!.verifications={};futureDiagnosis.diagnostic!.diagnostic.diagnoses[0].submittedAt=before.simNow+1;
 expect(()=>f.runner.restoreSession(futureDiagnosis)).toThrow();expect(f.runner.exportSession()).toEqual(before);
 }finally{f.runner.stop();}
});
