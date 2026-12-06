import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
import type { SessionSnapshot } from '../types';
import { timedSafetyFixture } from './fixtures/fivePreventionSession';
function domain(snapshot: SessionSnapshot) { if (!snapshot.state.safety?.enabled)
    throw new Error('fixture'); return snapshot.state.safety; }
function recordedFixture() { const f = timedSafetyFixture(); f.runner.executeAction({ type: 'VOLTAGE_TOOL_PRECHECK', toolId: 'voltage-tool-shared', regionId: 'region-fixed-work' }); for (const phase of ['L1', 'L2', 'L3'] as const) {
    f.runner.executeAction({ type: 'VOLTAGE_TEST', toolId: 'voltage-tool-shared', pointId: 'test-point-fixed', phase });
    f.clock.advance(500);
} f.runner.executeAction({ type: 'VOLTAGE_TOOL_POSTCHECK', toolId: 'voltage-tool-shared', regionId: 'region-fixed-work' }); return f; }
const invalidCases: Array<[
    string,
    (snapshot: SessionSnapshot) => void
]> = [
    ['缺安全域', snapshot => { delete snapshot.state.safety; }],
    ['缺工具库存', snapshot => { delete domain(snapshot).voltageTools['voltage-tool-shared']; }],
    ['缺地线相事实', snapshot => { delete domain(snapshot).portableEarths['portable-earth-shared'].conductors.L1; }],
    ['未知机构枚举', snapshot => { Object.assign(domain(snapshot).isolationDevices['isolation-fixed'], { position: 'FLOATING' }); }],
    ['闭门内有人', snapshot => { domain(snapshot).compartments['compartment-fixed'].occupantIds = ['trainee']; }],
    ['同锁位双钥匙', snapshot => { for (const key of Object.values(domain(snapshot).keys)) {
            key.location = 'isolation-fixed';
            key.position = 'LOCKED';
        } }],
    ['验电记录虚构未来依赖', snapshot => { Object.values(domain(snapshot).voltageTests)[0].regionRevision += 1; }],
    ['漏点相伪装VALID', snapshot => { delete Object.values(domain(snapshot).voltageTests)[0].pointResults['test-point-fixed'].L2; }],
    ['同区域其他有效记录不能掩盖坏VALID记录', snapshot => { const s = domain(snapshot), record = Object.values(s.voltageTests)[0]; s.voltageTests['bad-valid'] = { ...structuredClone(record), id: 'bad-valid', pointResults: {} }; }],
    ['伪造证据有效期', snapshot => { Object.values(domain(snapshot).voltageTests)[0].expiresAt! += 600000; }],
    ['无来源危险事件', snapshot => { domain(snapshot).incidents.push({ id: 'phantom', kind: 'LIVE_ACCESS', inputEventId: 'no-event', regionId: 'region-fixed-work', sourcePaths: [], relatedIds: ['compartment-fixed'], attribution: 'EXTERNAL_SUPPLY', detectedAt: snapshot.simNow, status: 'ACTIVE' }); }],
];
test.each(invalidCases)('%s恢复失败保持现有事实/任务/分数/事件原子性', (label, mutate) => { const f = recordedFixture(), saved = f.runner.exportSession(), before = f.runner.exportSession(), tasks = f.clock.pendingCount(); mutate(saved); expect(() => f.runner.restoreSession(saved)).toThrow(); expect(f.runner.exportSession()).toEqual(before); expect(f.clock.pendingCount()).toBe(tasks); f.runner.stop(); });
test('移动机构必须有匹配任务，任务剩余/角色/依赖/因果不可伪造', () => { const f = timedSafetyFixture(); f.runner.executeAction({ type: 'VOLTAGE_TOOL_PRECHECK', toolId: 'voltage-tool-shared', regionId: 'region-fixed-work' }); f.runner.executeAction({ type: 'VOLTAGE_TEST', toolId: 'voltage-tool-shared', pointId: 'test-point-fixed', phase: 'L1' }); const saved = f.runner.exportSession(), before = f.runner.exportSession(); for (const mutation of [(snapshot: SessionSnapshot) => { domain(snapshot).pendingTasks[0].remainingMs = -1; }, (snapshot: SessionSnapshot) => { domain(snapshot).pendingTasks[0].causeId = 'phantom'; }, (snapshot: SessionSnapshot) => { domain(snapshot).pendingTasks[0].actorId = 'system'; }, (snapshot: SessionSnapshot) => { domain(snapshot).pendingTasks[0].dependencyRevisions['region-fixed-work'] = 999; }]) {
    const bad = structuredClone(saved);
    mutation(bad);
    expect(() => f.runner.restoreSession(bad)).toThrow();
    expect(f.runner.exportSession()).toEqual(before);
} f.runner.stop(); });
test('v2只迁移旧disabled课程并标旧录制INCOMPLETE，新五防课拒绝v2', () => { const f = timedSafetyFixture(), enabled = f.runner.exportSession(); enabled.schemaVersion = 2; expect(() => f.runner.restoreSession(enabled)).toThrow('v2'); const scenario = structuredClone(f.bundle.scenario); delete scenario.fivePrevention; const legacy = new ScenarioRunner({ ...f.bundle, scenario, fivePrevention: undefined, clock: new ManualClock() }); const old = legacy.exportSession(); old.schemaVersion = 2; legacy.restoreSession(old); expect(legacy.getState().safety).toEqual({ enabled: false }); expect(legacy.getRecordingStatus()).toBe('LEGACY_LOG_INCOMPLETE'); expect(legacy.exportSession().schemaVersion).toBe(4); legacy.stop(); f.runner.stop(); });
test('撤销恢复验电证据及到期单任务，不仅恢复电气接点', () => { const f = recordedFixture(); expect(f.runner.getSafetyFields('voltageTest', 'region-fixed-work')!.valid).toBe(true); const id = f.runner.takeSnapshot(); f.runner.executeAction({ type: 'SOURCE_CHANGE', payload: { utilityB_ok: false } }, 'SYSTEM'); expect(f.runner.getSafetyFields('voltageTest', 'region-fixed-work')!.valid).toBe(false); expect(f.runner.rollback(id, 'SYSTEM')).toBe(true); expect(f.runner.getSafetyFields('voltageTest', 'region-fixed-work')!.valid).toBe(true); expect(f.clock.pendingCount()).toBe(1); f.runner.stop(); });
