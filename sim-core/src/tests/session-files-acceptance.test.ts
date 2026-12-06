import { loadFrontendPure } from './helpers/loadFrontendPure';
const { createSessionImportGate, readSessionImport, importSessionSelection, downloadSessionJson, downloadReportJson, encodeSessionFile } = loadFrontendPure('store/sessionFiles.ts');
const { parseSessionFile, MAX_SESSION_FILE_BYTES: MAX_SESSION_BYTES } = loadFrontendPure('store/sessionRepository.ts');
const envelope = (time = 5) => ({ scenarioId: 'S1', mode: 'practice', snapshot: { schemaVersion: 2, configVersion: 'cfg', simNow: time, state: {} },
  deviceEvidence: { scope: 'teaching-simulation', devices: [{ deviceId: 'virtual', mechanism: { scope: 'teaching-parameters-not-site-calibrated' } }] } });
function deferred() { let resolve!: (text: string) => void; const promise = new Promise<string>(done => { resolve = done; }); return { promise, resolve }; }
function runtime(failAt?: string) {
  const scheduled: Array<() => void> = [], revoke = jest.fn(), create = jest.fn(() => 'blob:session');
  const target = { href: '', download: '', click: jest.fn(() => { if (failAt === 'click') throw new Error('click failed'); }) };
  const api = { createUrl: create, revokeUrl: revoke, createTarget: () => { if (failAt === 'target') throw new Error('target failed'); return target; },
    scheduleRelease: (release: () => void) => { if (failAt === 'schedule') throw new Error('schedule failed'); scheduled.push(release); } };
  return { api, scheduled, revoke, create, target };
}
describe('H-01 import/export file contract (no browser or layout assertion)', () => {
  test('download/import share the envelope and preserve teaching identity metadata', () => {
    const report = envelope(), text = encodeSessionFile(report);
    expect(parseSessionFile(text)).toEqual(expect.objectContaining(report));
    expect(JSON.parse(text).deviceEvidence.devices[0].mechanism.scope).toContain('teaching');
    expect(report.snapshot.simNow).toBe(5);
  });
  test('successful download defers release until after click; cleanup is independent and exactly once', () => {
    const r = runtime(); downloadSessionJson(envelope(), 'report.json', r.api);
    expect(r.target.click).toHaveBeenCalledTimes(1); expect(r.revoke).not.toHaveBeenCalled();
    expect(r.target.download).toBe('report.json'); expect(r.target.href).toBe('blob:session');
    r.scheduled[0](); r.scheduled[0](); expect(r.revoke).toHaveBeenCalledTimes(1);
  });
  test.each(['target','click','schedule'])('%s failure releases allocated URL and cannot change the session object', reason => {
    const r = runtime(reason), report = envelope(), before = structuredClone(report);
    expect(() => downloadSessionJson(report, 'report.json', r.api)).toThrow('failed');
    expect(r.revoke).toHaveBeenCalledTimes(1); expect(report).toEqual(before);
  });
  test('invalid/oversized export allocates no URL; oversized file is rejected before reading', async () => {
    const r = runtime(); expect(() => downloadSessionJson({}, 'bad.json', r.api)).toThrow();
    const report = envelope() as any; report.extra = 'a'.repeat(MAX_SESSION_BYTES);
    expect(() => downloadSessionJson(report, 'big.json', r.api)).toThrow('超过'); expect(r.create).not.toHaveBeenCalled();
    const read = jest.fn(); await expect(readSessionImport({ size: MAX_SESSION_BYTES + 1, text: read }, () => true)).rejects.toThrow('未读取');
    expect(read).not.toHaveBeenCalled();
  });
  test.each(['unmount','epoch'])('%s invalidates a pending read before any restore', async kind => {
    const gate = createSessionImportGate(), file = deferred(), restore = jest.fn(), scope = { mounted: true, epoch: 1 };
    const request = gate.begin(() => scope.mounted && scope.epoch === 1);
    const importing = readSessionImport({ size: 10, text: () => file.promise }, request.isCurrent).then(restore);
    if (kind === 'unmount') { scope.mounted = false; gate.invalidate(); } else scope.epoch++;
    file.resolve(JSON.stringify(envelope()));
    await expect(importing).rejects.toThrow('取消'); expect(restore).not.toHaveBeenCalled();
  });
  test('two selections resolve out of order: only the latest can restore', async () => {
    const gate = createSessionImportGate(), first = deferred(), second = deferred(), restored: number[] = [];
    const a = gate.begin(() => true); const firstResult = readSessionImport({ size: 10, text: () => first.promise }, a.isCurrent).then((saved: any) => restored.push(saved.snapshot.simNow));
    const b = gate.begin(() => true); const secondResult = readSessionImport({ size: 10, text: () => second.promise }, b.isCurrent).then((saved: any) => restored.push(saved.snapshot.simNow));
    second.resolve(JSON.stringify(envelope(2))); await secondResult; first.resolve(JSON.stringify(envelope(1)));
    await expect(firstResult).rejects.toThrow('取消'); expect(restored).toEqual([2]); expect(a.isLatest()).toBe(false);
  });
  test('a newer bad file does not revive the older read or modify current state', async () => {
    const gate = createSessionImportGate(), first = deferred(), restore = jest.fn(), active = envelope(99);
    const a = gate.begin(() => true), pending = readSessionImport({ size: 10, text: () => first.promise }, a.isCurrent).then(restore);
    const b = gate.begin(() => true);
    await expect(readSessionImport({ size: 1, text: async () => '{' }, b.isCurrent).then(restore)).rejects.toThrow('有效 JSON');
    first.resolve(JSON.stringify(envelope(1))); await expect(pending).rejects.toThrow('取消');
    expect(restore).not.toHaveBeenCalled(); expect(active.snapshot.simNow).toBe(99);
  });
});


test('stale import workflow cannot restore, show an old toast, or clear the latest file input after unmount', async () => {
  const gate = createSessionImportGate(), file = deferred(); let mounted = true;
  const request = gate.begin(() => mounted);
  const handlers = { restore: jest.fn(), scopeCurrent: () => mounted, success: jest.fn(), error: jest.fn(), settle: jest.fn() };
  const pending = importSessionSelection({ size: 10, text: () => file.promise }, request, handlers);
  mounted = false; gate.invalidate(); file.resolve(JSON.stringify(envelope())); await pending;
  for (const fn of [handlers.restore, handlers.success, handlers.error, handlers.settle]) expect(fn).not.toHaveBeenCalled();
});
test('workflow reports a current parse failure without restoring or pausing the session', async () => {
  const gate = createSessionImportGate(), request = gate.begin(() => true);
  const handlers = { restore: jest.fn(), scopeCurrent: () => true, success: jest.fn(), error: jest.fn(), settle: jest.fn() };
  await importSessionSelection({ size: 1, text: async () => '{' }, request, handlers);
  expect(handlers.restore).not.toHaveBeenCalled(); expect(handlers.success).not.toHaveBeenCalled();
  expect(handlers.error).toHaveBeenCalledTimes(1); expect(handlers.settle).toHaveBeenCalledTimes(1);
});
test('successful restore may change epoch itself and still reports success once', async () => {
  const gate = createSessionImportGate(); let epoch = 1;
  const request = gate.begin(() => epoch === 1);
  const handlers = { restore: jest.fn(() => { epoch++; }), scopeCurrent: () => true, success: jest.fn(), error: jest.fn() };
  await importSessionSelection({ size: 100, text: async () => JSON.stringify(envelope()) }, request, handlers);
  expect(handlers.restore).toHaveBeenCalledTimes(1); expect(handlers.success).toHaveBeenCalledTimes(1); expect(handlers.error).not.toHaveBeenCalled();
});


test.each(['reset','new-selection'])('parse-to-restore microtask race: %s cancels before invoking restore', async kind => {
  const gate = createSessionImportGate(); let epoch = 1;
  const request = gate.begin(() => epoch === 1);
  const handlers = { restore: jest.fn(), scopeCurrent: () => true, success: jest.fn(), error: jest.fn() };
  const pending = importSessionSelection({ size: 100, text: async () => JSON.stringify(envelope()) }, request, handlers);
  // readSessionImport parses in its continuation first; this microtask runs before the outer await resumes.
  queueMicrotask(() => { if (kind === 'reset') epoch++; else gate.begin(() => true); });
  await pending;
  expect(handlers.restore).not.toHaveBeenCalled(); expect(handlers.success).not.toHaveBeenCalled(); expect(handlers.error).not.toHaveBeenCalled();
});

import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { ManualClock } from '../engine/SimulationClock';
test('reimporting the same valid file twice preserves kernel business state, simulation time, score and operation log', async () => {
  const loader = new ConfigLoader('./config-data'), topology = loader.loadTopology();
  const runner = new ScenarioRunner({ topology, rules: loader.loadRules(), scenario: loader.loadScenario('S1_T1_MAINT_TO_T2'),
    deviceProfiles: loader.loadDeviceProfiles(topology)!, clock: new ManualClock() });
  const saved = { scenarioId: runner.getScenarioInfo().id, mode: 'practice', snapshot: runner.exportSession() };
  const text = encodeSessionFile(saved), before = runner.getState(), score = runner.getScore(), operations = runner.getOperationLog();
  const gate = createSessionImportGate(), success = jest.fn(), error = jest.fn();
  for (let attempt = 0; attempt < 2; attempt++) {
    const epoch = runner.getOperationEpoch(), request = gate.begin(() => runner.getOperationEpoch() === epoch);
    await importSessionSelection({ size: new TextEncoder().encode(text).byteLength, text: async () => text }, request, {
      restore: (value: any) => runner.restoreSession(value.snapshot), scopeCurrent: () => true, success, error,
    });
  }
  expect(error).not.toHaveBeenCalled(); expect(success).toHaveBeenCalledTimes(2);
  const { timestamp: oldTimestamp, ...beforeBusiness } = before;
  const { timestamp: newTimestamp, ...afterBusiness } = runner.getState();
  expect(afterBusiness).toEqual(beforeBusiness); expect(newTimestamp).toBeGreaterThanOrEqual(oldTimestamp);
  expect(runner.exportSession().simNow).toBe(saved.snapshot.simNow);
  expect(runner.getScore()).toBe(score); expect(runner.getOperationLog()).toEqual(operations);
  runner.stop();
});

test('完整恢复文件超过快速缓存仍可无损导出导入并含容量说明',()=>{const value={...envelope(),history:'完整历史'.repeat(400000)};const text=encodeSessionFile(value);expect(Buffer.byteLength(text)).toBeGreaterThan(4*1024*1024);const restored=parseSessionFile(text);expect(restored.history).toBe(value.history);expect(restored.storagePolicy).toMatchObject({completeFileBytes:128*1024*1024,historyPolicy:'PRESERVE_ALL'});});

test('学员报告无需snapshot可下载，超过完整文件预算不创建URL',()=>{const r=runtime();const learner={scenarioId:'DX08',timeline:[],observations:[]};downloadReportJson(learner,'learner.json',r.api);expect(r.create).toHaveBeenCalledTimes(1);expect(learner).not.toHaveProperty('snapshot');const huge={text:'x'.repeat(MAX_SESSION_BYTES)};const blocked=runtime();expect(()=>downloadReportJson(huge,'huge.json',blocked.api)).toThrow('超过');expect(blocked.create).not.toHaveBeenCalled();});
