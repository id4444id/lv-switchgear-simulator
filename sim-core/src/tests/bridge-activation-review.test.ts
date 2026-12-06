import { loadFrontendPure } from './helpers/loadFrontendPure';
function setup() {
  const { deviceOperations } = loadFrontendPure('animation/deviceOperation.ts');
  const flags = { failCreate: false, failSimulation: false, failLoad: false, failSession: false, failStart: false, failRestore: false };
  const simulations: any[] = [], sessions: any[] = [];
  class Simulation {
    stopped = false; commands = 0;
    state: any = { nodes: {}, breakers: {}, switches: {}, ats: {}, keys: {}, cabinets: {}, timestamp: 0 };
    constructor() { if (flags.failSimulation) throw new Error('bad simulation config'); simulations.push(this); }
    private readonlyView?: Readonly<typeof this.state>;
    getState() { return structuredClone(this.state); }
    getReadonlyState() {
      if (!this.readonlyView) {
        const freeze = (value: any): any => {
          if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
          return value;
        };
        this.readonlyView = freeze(this.getState());
      }
      return this.readonlyView;
    }
    protected invalidateReadonlyState() { this.readonlyView = undefined; }
    stop() { this.stopped = true; }
    checkRules() { return { allowed: true }; }
    executeAction() { this.commands++; this.state.timestamp++; this.invalidateReadonlyState(); return { success: true, allowed: true }; }
    getScore() { return 100; }
    exportSession() { return { state: this.getState(), simNow: 0 }; }
  }
  class Runner extends Simulation {
    isPaused() { return false; }
    restoreSession(snapshot: any) { if (flags.failRestore) throw new Error('bad snapshot'); this.state = structuredClone(snapshot.state); this.invalidateReadonlyState(); }
  }
  const scenario = { id: 'SCENE', version: '1' };
  const provider = { shared: { topology: { version: '1', nodes: [], devices: [] }, rules: { rules: [] } },
    catalog: { scenarios: [{ id: 'SCENE', modeOptions: { practice: true, exam: false, demo: true } }] },
    preloadScenario: async () => { if (flags.failLoad) throw new Error('bad scenario data'); return { scenario }; } };
  class Provider { static async create() { if (flags.failCreate) throw new Error('bad fetched config'); return provider; } }
  class Session {
    destroyed = false; runner: Runner; clock = { isPaused: () => false };
    constructor(private config: any) { if (flags.failSession) throw new Error('bad session config'); this.runner = new Runner(); sessions.push(this); }
    start() { if (flags.failStart) throw new Error('bad T0'); this.config.onStateChange?.(); }
    pause() {}
    destroy() { this.destroyed = true; }
  }
  class Replay { compareWithRecordedSession() { return { verified: true }; } }
  const api = loadFrontendPure('bridge/SimBridge.ts', {
    'lv-switchgear-sim-core': { serviceMapForDiagnosticScenario:require('../config/virtualServiceOverrides').serviceMapForDiagnosticScenario, BrowserSimulation: Simulation, ScenarioRunner: Runner, TrainingSession: Session,
      SessionClock: class { constructor(public now = 0) {} }, ReplayEngine: Replay, replayInputFromSnapshot: (_id: string, snapshot: unknown) => snapshot },
    './configProvider': { BrowserConfigProvider: Provider }, '../animation/deviceOperation': { deviceOperations },
  });
  return { bridge: new api.SimBridge(), flags, provider, simulations, sessions, deviceOperations };
}
describe('review: Bridge candidate activation is atomic', () => {
  test.each(['failCreate','failSimulation'])('initialize %s keeps prior configuration, session and lease', async flag => {
    const f = setup(); await f.bridge.initialize(); await f.bridge.loadScenario('SCENE');
    const state = f.bridge.getState(), topology = f.bridge.getTopology(), epoch = f.bridge.getOperationEpoch();
    f.deviceOperations.begin('device', 'CLOSE'); (f.flags as any)[flag] = true;
    await expect(f.bridge.initialize()).rejects.toThrow();
    expect(f.bridge.getState()).toEqual(state); expect(f.bridge.getTopology()).toBe(topology);
    expect(f.bridge.getCurrentScenarioId()).toBe('SCENE'); expect(f.bridge.getOperationEpoch()).toBe(epoch);
    expect(f.sessions[0].destroyed).toBe(false); expect(f.deviceOperations.getSnapshot('device').busy).toBe(true);
  });
  test.each(['failLoad','failSession','failStart'])('loadScenario %s does not cancel current pending operation or destroy old session', async flag => {
    const f = setup(); await f.bridge.initialize(); await f.bridge.loadScenario('SCENE');
    const before = f.bridge.getState(), epoch = f.bridge.getOperationEpoch(); f.deviceOperations.begin('device', 'CLOSE');
    (f.flags as any)[flag] = true;
    await expect(f.bridge.loadScenario('SCENE')).rejects.toThrow();
    expect(f.bridge.getState()).toEqual(before); expect(f.bridge.getOperationEpoch()).toBe(epoch);
    expect(f.sessions[0].destroyed).toBe(false); expect(f.deviceOperations.getSnapshot('device').busy).toBe(true);
    if (flag === 'failStart') expect(f.sessions[1].destroyed).toBe(true);
  });
  test('unsupported mode is rejected before activation; successful replacement then cancels pending work once', async () => {
    const f = setup(); await f.bridge.initialize(); await f.bridge.loadScenario('SCENE'); const epoch = f.bridge.getOperationEpoch();
    f.deviceOperations.begin('device', 'CLOSE');
    await expect(f.bridge.loadScenario('SCENE','exam')).rejects.toThrow('不支持');
    expect(f.bridge.getOperationEpoch()).toBe(epoch); expect(f.deviceOperations.getSnapshot('device').busy).toBe(true);
    await f.bridge.loadScenario('SCENE','practice'); expect(f.sessions[0].destroyed).toBe(true);
    expect(f.deviceOperations.getSnapshot('device').busy).toBe(false); expect(f.bridge.getOperationEpoch()).toBe(epoch + 1);
  });
  test('successful session replacement releases an already submitted old lease without letting its callback unlock a new operation', async () => {
    const f = setup(); await f.bridge.initialize(); await f.bridge.loadScenario('SCENE');
    const old = f.deviceOperations.begin('device','CLOSE'); f.deviceOperations.commit(old, () => ({ success: true }));
    expect(f.deviceOperations.getSnapshot('device').committed).toBe(true);
    await f.bridge.loadScenario('SCENE');
    const current = f.deviceOperations.begin('device','OPEN'); expect(current).not.toBeNull();
    f.deviceOperations.finish(old,'COMPLETED');
    expect(f.deviceOperations.getSnapshot('device')).toMatchObject({ id: current.id, busy: true });
  });
  test('restore failure keeps old leases, successful restore and stop discard only the prior session leases', async () => {
    const f = setup(); await f.bridge.initialize(); await f.bridge.loadScenario('SCENE');
    const old = f.deviceOperations.begin('device','CLOSE'); f.deviceOperations.commit(old, () => ({ success: true }));
    const epoch = f.bridge.getOperationEpoch(), saved = f.bridge.exportSession();
    f.flags.failRestore = true;
    expect(() => f.bridge.restoreSession(saved)).toThrow('bad snapshot');
    expect(f.bridge.getOperationEpoch()).toBe(epoch); expect(f.deviceOperations.getSnapshot('device').busy).toBe(true);
    expect(f.sessions[0].destroyed).toBe(false);
    f.flags.failRestore = false; f.bridge.restoreSession(saved);
    const current = f.deviceOperations.begin('device','OPEN'); expect(current).not.toBeNull();
    f.deviceOperations.finish(old,'COMPLETED'); expect(f.deviceOperations.getSnapshot('device').id).toBe(current.id);
    expect(f.deviceOperations.getSnapshot('device').busy).toBe(true);
    f.deviceOperations.commit(current, () => ({ success: true })); f.bridge.stopScenario();
    const fresh = f.deviceOperations.begin('device','OPEN'); expect(fresh).not.toBeNull();
    f.deviceOperations.finish(current,'COMPLETED'); expect(f.deviceOperations.getSnapshot('device').id).toBe(fresh.id);
    expect(f.deviceOperations.getSnapshot('device').busy).toBe(true);
  });
  test('user busy gate rejects other entries, owned commit proceeds once, replay comparison stays read-only', async () => {
    const f = setup(); await f.bridge.initialize(); await f.bridge.loadScenario('SCENE');
    const token = f.deviceOperations.begin('device','CLOSE'), runner = f.sessions[0].runner;
    expect(f.bridge.dispatch({ type: 'CLOSE', deviceId: 'device' })).toMatchObject({ success: false, reasonCode: 'DEVICE_BUSY' });
    expect(runner.commands).toBe(0); expect(f.bridge.compareRecordedSession()).toEqual({ verified: true });
    expect(runner.commands).toBe(0); expect(f.deviceOperations.getSnapshot('device').busy).toBe(true);
    f.deviceOperations.commit(token, () => f.bridge.dispatch({ type: 'CLOSE', deviceId: 'device' }));
    expect(runner.commands).toBe(1);
  });
});
