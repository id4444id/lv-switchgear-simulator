import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { Action } from '../types';

describe('Chrome review regressions', () => {
  const loader = new ConfigLoader('./config-data');
  test('scheduled source events notify subscribers without trainee action', () => {
    jest.useFakeTimers();
    const onStateChange = jest.fn();
    const raw = loader.loadScenario('S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3');
    const runner = new ScenarioRunner({ topology: loader.loadTopology(), rules: loader.loadRules(),
      scenario: { ...raw, parameters: { ...raw.parameters, gen_start_delay_ms: 100 } }, onStateChange });
    try {
      runner.start();
      onStateChange.mockClear();
      jest.advanceTimersByTime(100);
      expect(onStateChange).toHaveBeenCalledWith(expect.objectContaining({ gen: { running: true, ready: true } }));
    } finally { runner.stop(); jest.useRealTimers(); }
  });
  test('S3 return goals require actual generator backfeed before restoration', () => {
    const runner = new ScenarioRunner({ topology: loader.loadTopology(), rules: loader.loadRules(), scenario: loader.loadScenario('S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3') });
    const goals = () => Object.fromEntries(runner.checkObjectives().map(o => [o.id, o.passed]));
    const act = (action: Action) => expect(runner.executeAction(action).success).toBe(true);
    expect(runner.getState().breakers['3AA0'].engagement).toEqual({ primary_clusters: 'ENGAGED', secondary_control: 'ENGAGED' });
    expect(goals().OBJ3).toBe(false); // 3AA0 is initially closed, but this is not a completed return.
    runner.start();
    try {
      act({ type: 'BREAKER_OPEN', breakerId: '3AA0' });
      act({ type: 'BREAKER_RACK_OUT', breakerId: '3AA0' });
      act({ type: 'BREAKER_RACK_OUT', breakerId: '3AA0' });
      act({ type: 'SOURCE_CHANGE', payload: { gen: { running: true, ready: true } } });
      act({ type: 'BREAKER_RACK_IN', breakerId: '3AA8' });
      act({ type: 'BREAKER_RACK_IN', breakerId: '3AA8' });
      act({ type: 'BREAKER_CHARGE', breakerId: '3AA8' });
      act({ type: 'BREAKER_CLOSE', breakerId: '3AA8' });
      act({ type: 'ATS_SET_SOURCE', atsId: '3AA7', requestedSource: 'EMERGENCY' });
      act({ type: 'ATS_CLOSE_OUTPUT', atsId: '3AA7' });
      expect(goals()).toMatchObject({ OBJ_GEN: true, OBJ1: false, OBJ3: false });
      runner.trigger('GRID_RESTORED');
      act({ type: 'ATS_OPEN_OUTPUT', atsId: '3AA7' });
      act({ type: 'BREAKER_RACK_IN', breakerId: '3AA0' });
      act({ type: 'BREAKER_RACK_IN', breakerId: '3AA0' });
      act({ type: 'BREAKER_CHARGE', breakerId: '3AA0' });
      act({ type: 'BREAKER_CLOSE', breakerId: '3AA0' });
      expect(runner.isComplete()).toBe(true);
    } finally { runner.stop(); }
  });
});
