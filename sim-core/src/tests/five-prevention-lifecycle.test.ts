import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import { VoltageTestEngine } from '../engine/VoltageTestEngine';
import { SafetyTopology } from '../engine/SafetyTopology';
import { planPortableEarth } from '../models/PortableEarth';
import { ReplayEngine, replayInputFromSnapshot } from '../engine/ReplayEngine';
import { bundleProvider } from '../config/ConfigProvider';
import { timedSafetyFixture } from './fixtures/fivePreventionSession';
import { safetyFixture } from './fixtures/fivePrevention';
function completeVoltage(f: ReturnType<typeof timedSafetyFixture>) {
    expect(f.runner.executeAction({ type: 'VOLTAGE_TOOL_PRECHECK', toolId: 'voltage-tool-shared', regionId: 'region-fixed-work' }).success).toBe(true);
    for (const phase of ['L1', 'L2', 'L3'] as const) {
        expect(f.runner.executeAction({ type: 'VOLTAGE_TEST', toolId: 'voltage-tool-shared', pointId: 'test-point-fixed', phase }).success).toBe(true);
        f.clock.advance(500);
    }
    expect(f.runner.executeAction({ type: 'VOLTAGE_TOOL_POSTCHECK', toolId: 'voltage-tool-shared', regionId: 'region-fixed-work' }).success).toBe(true);
}
test('验电过期由单个仿真任务发布派生事件，保存恢复仍到同一截止且完整重放', () => {
    const f = timedSafetyFixture();
    completeVoltage(f);
    f.clock.advance(12000);
    const saved = f.runner.exportSession(), clock = new ManualClock(0), restored = new ScenarioRunner({ ...f.bundle, clock });
    restored.restoreSession(saved);
    f.runner.stop();
    expect(clock.pendingCount()).toBe(1);
    clock.advance(47999);
    expect(restored.getSafetyFields('voltageTest', 'region-fixed-work')!.valid).toBe(true);
    clock.advance(1);
    expect(restored.getSafetyFields('voltageTest', 'region-fixed-work')!.valid).toBe(false);
    expect(restored.getSafetyFields('voltageTest', 'region-fixed-work')!.status).toBe('STALE');
    expect(restored.getSessionEvents().some(event => event.origin === 'DERIVED' && event.event.kind === 'SAFETY_EVIDENCE_EXPIRED')).toBe(true);
    const comparison = new ReplayEngine(bundleProvider(f.bundle)).compareWithRecordedSession(replayInputFromSnapshot(f.bundle.scenario.id, restored.exportSession()));
    expect({ status: comparison.status, field: comparison.firstDifference?.field, reason: comparison.reason }).toEqual({ status: 'VERIFIED', field: undefined, reason: undefined });
    restored.stop();
    expect(clock.pendingCount()).toBe(0);
});
test('延时验电期间边界开合再回原值，不复活启动前依赖和工具前检', () => {
    const f = timedSafetyFixture();
    f.runner.executeAction({ type: 'VOLTAGE_TOOL_PRECHECK', toolId: 'voltage-tool-shared', regionId: 'region-fixed-work' });
    f.runner.executeAction({ type: 'VOLTAGE_TEST', toolId: 'voltage-tool-shared', pointId: 'test-point-fixed', phase: 'L1' });
    f.runner.executeAction({ type: 'SOURCE_CHANGE', payload: { utilityB_ok: false } }, 'SYSTEM');
    f.runner.executeAction({ type: 'SOURCE_CHANGE', payload: { utilityB_ok: true } }, 'SYSTEM');
    f.clock.advance(500);
    const state = f.runner.getState().safety;
    expect(state?.enabled && state.pendingTasks).toEqual([]);
    expect(state?.enabled && state.voltageTools['voltage-tool-shared'].preCheck).toBe('NOT_DONE');
    expect(f.runner.getSafetyFields('voltageTest', 'region-fixed-work')!.valid).toBe(false);
    expect(f.runner.getOperationLog().some(entry => entry.reasonCode === 'SAFETY_TASK_DEPENDENCY_CHANGED')).toBe(true);
    f.runner.stop();
});
test('多个验电点必须逐点逐相，其他点DEAD不能覆盖本点LIVE', () => {
    const f = safetyFixture(), definition = f.definition, engine = new VoltageTestEngine(definition), topology = new SafetyTopology(f.topology, definition);
    const point = definition.voltageTestPoints.find(point => point.id === 'test-point-fixed')!;
    definition.voltageTestPoints.push({ ...point, id: 'test-point-fixed-second' });
    const apply = (action: Parameters<VoltageTestEngine['plan']>[0]) => engine.plan(action, f.safety, topology.project(f.state), f.context);
    apply({ type: 'VOLTAGE_TOOL_PRECHECK', toolId: 'voltage-tool-shared', regionId: 'region-fixed-work' });
    apply({ type: 'VOLTAGE_TEST', toolId: 'voltage-tool-shared', pointId: point.id, phase: 'L1' });
    for (const phase of ['L2', 'L3'] as const)
        apply({ type: 'VOLTAGE_TEST', toolId: 'voltage-tool-shared', pointId: 'test-point-fixed-second', phase });
    expect(() => apply({ type: 'VOLTAGE_TOOL_POSTCHECK', toolId: 'voltage-tool-shared', regionId: 'region-fixed-work' })).toThrow('每个规定检测点');
    const view = topology.project(f.state);
    for (const id of point.terminalIds)
        view.regions[point.regionId].terminalVoltages[id] = 'LIVE';
    engine.plan({ type: 'VOLTAGE_TEST', toolId: 'voltage-tool-shared', pointId: point.id, phase: 'L1' }, f.safety, view, f.context);
    apply({ type: 'VOLTAGE_TEST', toolId: 'voltage-tool-shared', pointId: 'test-point-fixed-second', phase: 'L1' });
    expect(Object.values(f.safety.voltageTests)[0].phaseResults.L1).toBe('LIVE');
});
test('地线不能跨区域混接，缺相连接事实不默认为已拆', () => {
    const f = safetyFixture(), kit = f.safety.portableEarths['portable-earth-shared'];
    const fixed=f.definition.earthingPoints.find(point=>point.id==='earth-point-fixed')!;
    const second={...fixed,id:'same-domain-other-region-point',regionId:'region-fixed-main-output'};
    f.definition.earthingPoints.push(second);
    f.definition.portableEarths[0].earthingPointIds.push(second.id);
    kit.groundEnd = 'CONNECTED';
    kit.groundPointId = 'earth-point-fixed';
    kit.ownerId = f.context.actorId;
    kit.workId = 'work';
    kit.conductors.L1 = { state: 'CONNECTED', regionId: 'region-fixed-work', earthingPointId: 'earth-point-fixed' };
    expect(() => planPortableEarth({ type: 'PORTABLE_EARTH_PHASE_CONNECT', kitId: kit.id, phase: 'L2', earthingPointId: second.id, workId: 'work' }, kit, f.definition, f.context)).toThrow('不同作业区域');
    delete kit.conductors.L2;
    expect(() => planPortableEarth({ type: 'PORTABLE_EARTH_PHASE_DISCONNECT', kitId: kit.id, phase: 'L2' }, kit, f.definition, f.context)).toThrow('位置未知');
});

test('共享工具不同区域检测保留各自合格记录，物理工具故障才使两者失效',()=>{
  const f=timedSafetyFixture();
  for(const [regionId,pointId]of [['region-fixed-work','test-point-fixed'],['region-cart-work','test-point-cart']]as const){
    expect(f.runner.executeAction({type:'VOLTAGE_TOOL_PRECHECK',toolId:'voltage-tool-shared',regionId}).success).toBe(true);
    for(const phase of ['L1','L2','L3']as const){expect(f.runner.executeAction({type:'VOLTAGE_TEST',toolId:'voltage-tool-shared',pointId,phase}).success).toBe(true);f.clock.advance(500);}
    expect(f.runner.executeAction({type:'VOLTAGE_TOOL_POSTCHECK',toolId:'voltage-tool-shared',regionId}).success).toBe(true);
  }
  for(const id of ['region-fixed-work','region-cart-work'])expect(f.runner.getSafetyFields('voltageTest',id)!.valid).toBe(true);
  const recording=f.runner.exportSession(),comparison=new ReplayEngine(bundleProvider(f.bundle)).compareWithRecordedSession(replayInputFromSnapshot(f.bundle.scenario.id,recording));
  expect({status:comparison.status,field:comparison.firstDifference?.field,reason:comparison.reason}).toEqual({status:'VERIFIED',field:undefined,reason:undefined});
  expect(f.runner.executeAction({type:'SAFETY_FAULT_INJECT',faultId:'shared-tool-failure',targetId:'voltage-tool-shared',faultKind:'VOLTAGE_TOOL_FAILURE'},'SYSTEM').success).toBe(true);
  for(const id of ['region-fixed-work','region-cart-work'])expect(f.runner.getSafetyFields('voltageTest',id)!.valid).toBe(false);f.runner.stop();
});

test('subset课程只列启用设备/区域动作，越界工具点位和钥匙锁位在提交时同样拒绝',()=>{
  const f=timedSafetyFixture();f.runner.stop();const scope=f.bundle.scenario.fivePrevention;if(!scope?.enabled)throw new Error('fixture');
  scope.deviceIds=['cabinet-fixed'];scope.regionIds=f.definition.devices.find(device=>device.id==='cabinet-fixed')!.regionIds;
  scope.initialState.isolationDevices={'isolation-fixed':scope.initialState.isolationDevices['isolation-fixed']};scope.initialState.earthingDevices={};scope.initialState.compartments={'compartment-fixed':scope.initialState.compartments['compartment-fixed']};
  const runner=new ScenarioRunner({...f.bundle,clock:new ManualClock()});
  expect(Object.keys(runner.getSafetyView().topology!.regions).sort()).toEqual([...scope.regionIds].sort());expect(runner.getSafetyActionOptions('cabinet-cart')).toEqual([]);
  const options=runner.getSafetyActionOptions('cabinet-fixed');expect(options.some(option=>'regionId'in option.action&&!scope.regionIds.includes(option.action.regionId))).toBe(false);expect(options.some(option=>'lockId'in option.action&&option.action.lockId==='isolation-cart')).toBe(false);
  const before=runner.getState();expect(runner.executeAction({type:'VOLTAGE_TOOL_PRECHECK',toolId:'voltage-tool-shared',regionId:'region-cart-work'}).success).toBe(false);expect(runner.executeAction({type:'SAFETY_KEY_INSERT',keyId:'key-cart',lockId:'isolation-cart'}).success).toBe(false);expect(runner.getState()).toEqual(before);runner.stop();
});
test('取消新的检测会话不抹去另一已完成区域的合法证据',()=>{const f=timedSafetyFixture();completeVoltage(f);expect(f.runner.getSafetyFields('voltageTest','region-fixed-work')!.valid).toBe(true);f.runner.executeAction({type:'VOLTAGE_TOOL_PRECHECK',toolId:'voltage-tool-shared',regionId:'region-cart-work'});f.runner.executeAction({type:'VOLTAGE_TEST',toolId:'voltage-tool-shared',pointId:'test-point-cart',phase:'L1'});f.clock.advance(200);expect(f.runner.executeAction({type:'VOLTAGE_TOOL_CANCEL',toolId:'voltage-tool-shared'}).success).toBe(true);f.clock.advance(500);expect(f.runner.getSafetyFields('voltageTest','region-fixed-work')!.valid).toBe(true);expect(f.runner.getSafetyFields('voltageTest','region-cart-work')!.valid).toBe(false);expect(f.runner.getSafetyFields('tool','voltage-tool-shared')!.ownerId).toBeNull();f.runner.stop();});
