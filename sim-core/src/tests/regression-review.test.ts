import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { Action } from '../types';
import { ManualClock } from '../engine/SimulationClock';

describe('Chrome review regressions', () => {
  const loader = new ConfigLoader('./config-data');
  test('S3 考核通过课程事件启动油机与来电确认，无需教员注入入口', () => {
    const scenario = loader.loadScenario('S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3');
    const clock = new ManualClock();
    const runner = new ScenarioRunner({ topology: loader.loadTopology(), rules: loader.loadRules(), scenario, clock, mode: 'exam' });
    runner.start();
    try {
      expect(runner.submitCheck('RESTORE_NOTICE').accepted).toBe(false);
      expect(runner.getState().sources.utilityA_ok).toBe(false);
      clock.advance(scenario.parameters.gen_start_delay_ms);
      expect(runner.getState().gen).toEqual({ phase: 'READY', running: true, ready: true });
      const act = (action: Action) => expect(runner.executeAction(action).success).toBe(true);
      act({ type: 'BREAKER_OPEN', breakerId: '3AA0' });
      act({ type: 'BREAKER_RACK_OUT', breakerId: '3AA0' });
      act({ type: 'BREAKER_RACK_OUT', breakerId: '3AA0' });
      expect(runner.submitCheck('ISO_3AA0').accepted).toBe(true);
      act({ type: 'BREAKER_RACK_IN', breakerId: '3AA8' });
      act({ type: 'BREAKER_RACK_IN', breakerId: '3AA8' });
      act({ type: 'BREAKER_CHARGE', breakerId: '3AA8' });
      act({ type: 'BREAKER_CLOSE', breakerId: '3AA8' });
      act({ type: 'ATS_SET_SOURCE', atsId: '3AA7', requestedSource: 'EMERGENCY' });
      act({ type: 'ATS_CLOSE_OUTPUT', atsId: '3AA7' });
      expect(runner.submitCheck('ATS_EMERG').accepted).toBe(true);
      expect(runner.submitCheck('RESTORE_NOTICE').accepted).toBe(true);
      expect(runner.getState().sources.utilityA_ok).toBe(true);
      expect(runner.getState().sources.utilityB_ok).toBe(true);
    } finally { runner.stop(); }
  });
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
      expect(onStateChange).toHaveBeenCalledWith(expect.objectContaining({ gen: { phase: 'READY', running: true, ready: true } }));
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
      expect(runner.submitCheck('ISO_3AA0').accepted).toBe(true);
      act({ type: 'SOURCE_CHANGE', payload: { gen: { running: true, ready: true } } });
      act({ type: 'BREAKER_RACK_IN', breakerId: '3AA8' });
      act({ type: 'BREAKER_RACK_IN', breakerId: '3AA8' });
      act({ type: 'BREAKER_CHARGE', breakerId: '3AA8' });
      act({ type: 'BREAKER_CLOSE', breakerId: '3AA8' });
      act({ type: 'ATS_SET_SOURCE', atsId: '3AA7', requestedSource: 'EMERGENCY' });
      act({ type: 'ATS_CLOSE_OUTPUT', atsId: '3AA7' });
      expect(runner.submitCheck('ATS_EMERG').accepted).toBe(true);
      expect(goals()).toMatchObject({ OBJ_GEN: true, OBJ1: false, OBJ3: false });
      expect(runner.submitCheck('RESTORE_NOTICE').accepted).toBe(true);
      act({ type: 'ATS_OPEN_OUTPUT', atsId: '3AA7' });
      act({ type: 'BREAKER_RACK_IN', breakerId: '3AA0' });
      act({ type: 'BREAKER_RACK_IN', breakerId: '3AA0' });
      act({ type: 'BREAKER_CHARGE', breakerId: '3AA0' });
      act({ type: 'BREAKER_CLOSE', breakerId: '3AA0' });
      expect(runner.submitCheck('RESTORE_3AA0').accepted).toBe(true);
      expect(runner.isComplete()).toBe(true);
    } finally { runner.stop(); }
  });
});
