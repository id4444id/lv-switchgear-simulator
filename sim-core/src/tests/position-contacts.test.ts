/**
 * D-05 位置触点与一次/二次回路由档位派生：
 * CE/CT/CD 必须 one-hot，一次/二次接入必须与档位一致（界面上的指示灯只是这份状态的显示）。
 */

import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';
import { RulesConfig, TopologyConfig } from '../types';

describe('D-05 位置触点与回路接入', () => {
  let loader: ConfigLoader;
  let topology: TopologyConfig;
  let rules: RulesConfig;

  beforeAll(() => {
    loader = new ConfigLoader('./config-data');
    topology = loader.loadTopology();
    rules = loader.loadRules();
  });

  function makeRunner(): ScenarioRunner {
    return new ScenarioRunner({ topology, rules, scenario: loader.loadScenario('S1_T1_MAINT_TO_T2') });
  }

  function execOK(r: ScenarioRunner, action: any) {
    const result = r.executeAction(action);
    if (!result.success) throw new Error(`步骤失败 ${JSON.stringify(action)}: ${result.error}`);
    return result;
  }

  const breaker = (r: ScenarioRunner) => r.getState().breakers['1AA0'];

  test('工作位：CE 接入、一次+二次接入', () => {
    const r = makeRunner();
    expect(breaker(r).position_contacts).toEqual({ CE: true, CT: false, CD: false });
    expect(breaker(r).engagement).toEqual({ primary_clusters: 'ENGAGED', secondary_control: 'ENGAGED' });
  });

  test('试验位：CT 接入、一次断开二次保持', () => {
    const r = makeRunner();
    execOK(r, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(r, { type: 'BREAKER_RACK_OUT', breakerId: '1AA0' });
    expect(breaker(r).pos).toBe('TEST');
    expect(breaker(r).position_contacts).toEqual({ CE: false, CT: true, CD: false });
    expect(breaker(r).engagement).toEqual({ primary_clusters: 'DISENGAGED', secondary_control: 'ENGAGED' });
  });

  test('分离位：CD 接入、一次+二次都断开', () => {
    const r = makeRunner();
    execOK(r, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(r, { type: 'BREAKER_RACK_OUT', breakerId: '1AA0' });
    execOK(r, { type: 'BREAKER_RACK_OUT', breakerId: '1AA0' });
    expect(breaker(r).pos).toBe('DISCONNECTED');
    expect(breaker(r).position_contacts).toEqual({ CE: false, CT: false, CD: true });
    expect(breaker(r).engagement).toEqual({ primary_clusters: 'DISENGAGED', secondary_control: 'DISENGAGED' });
  });

  test('三个位置触点始终 one-hot', () => {
    const r = makeRunner();
    const seen: string[] = [];
    const record = () => {
      const c = breaker(r).position_contacts!;
      const on = Object.entries(c).filter(([, v]) => v).map(([k]) => k);
      expect(on).toHaveLength(1);
      seen.push(on[0]);
    };
    record();
    execOK(r, { type: 'BREAKER_OPEN', breakerId: '1AA0' });
    execOK(r, { type: 'BREAKER_RACK_OUT', breakerId: '1AA0' });
    record();
    execOK(r, { type: 'BREAKER_RACK_OUT', breakerId: '1AA0' });
    record();
    execOK(r, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
    record();
    execOK(r, { type: 'BREAKER_RACK_IN', breakerId: '1AA0' });
    record();
    expect(seen).toEqual(['CE', 'CT', 'CD', 'CT', 'CE']);
  });
});
