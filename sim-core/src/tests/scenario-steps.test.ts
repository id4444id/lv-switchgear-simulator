/**
 * I-01 课程步骤映射校验：每一步都要能落到真实设备/动作/检查项上，
 * 不允许出现“剧本里写了、内核里不存在”的引用。
 */

import { ConfigLoader } from '../config';
import { Scenario, TopologyConfig } from '../types';

describe('I-01 五套课程步骤映射', () => {
  const loader = new ConfigLoader('./config-data');
  const topology: TopologyConfig = loader.loadTopology();
  const scenarios: Array<[string, Scenario]> = [
    ['S1', loader.loadScenario('S1_T1_MAINT_TO_T2')],
    ['S2', loader.loadScenario('S2_T4_MAINT_TO_T3')],
    ['S3', loader.loadScenario('S3_BLACKOUT_GEN_ATS_BACKFEED_BUS3')],
    ['S4', loader.loadScenario('S4_UTILITY1_LOSS')],
    ['S5', loader.loadScenario('S5_UTILITY2_LOSS')],
  ];

  /** 剧本 JSON 的实际形状（ScriptHint 类型未覆盖 device/action/subSteps，这里按真实数据校验） */
  interface HintShape {
    step: number; text?: string; device?: string; action?: string;
    payload?: { checkId?: string };
    subSteps?: Array<{ device?: string; action?: string; payload?: { checkId?: string } }>;
  }
  const hintsOf = (scenario: Scenario) => scenario.scriptHints as unknown as HintShape[];

  const deviceIds = new Set(topology.devices.map(d => d.id));
  const nodeIds = new Set(topology.nodes.map(n => n.id));
  const known = (id: string) => deviceIds.has(id) || nodeIds.has(id);

  /** 内核动作 + 剧本层动作（由 UI/演示引擎单独处理） */
  const allowedActions = new Set([
    'OPEN', 'CLOSE', 'SWITCH_ON', 'SWITCH_OFF', 'CHARGE', 'RACK_IN', 'RACK_OUT',
    'LOTO_TAG_ON', 'LOTO_TAG_OFF', 'KEY_INSERT', 'KEY_REMOVE',
    'ATS_SET_SOURCE', 'ATS_SET_EMERGENCY', 'ATS_CLOSE_OUTPUT', 'ATS_OPEN_OUTPUT',
    'START_GEN', 'SUBMIT_CHECK', 'TRIGGER_GRID_RESTORED',
  ]);

  test.each(scenarios)('%s 的每步都引用真实设备与合法动作', (tag, scenario) => {
    const problems: string[] = [];
    for (const hint of hintsOf(scenario)) {
      if (hint.device && !known(hint.device)) problems.push(`步骤 ${hint.step} 设备不存在: ${hint.device}`);
      if (hint.action && !allowedActions.has(hint.action)) problems.push(`步骤 ${hint.step} 未知动作: ${hint.action}`);
      for (const sub of hint.subSteps ?? []) {
        if (sub.device && !known(sub.device)) problems.push(`步骤 ${hint.step} 子步骤设备不存在: ${sub.device}`);
        if (sub.action && !allowedActions.has(sub.action)) problems.push(`步骤 ${hint.step} 子步骤动作未知: ${sub.action}`);
      }
    }
    expect(problems).toEqual([]);
  });

  test.each(scenarios)('%s 的检查项都能在 procedure 中找到', (tag, scenario) => {
    const stepIds = new Set((scenario.procedure?.steps ?? []).map(s => s.id));
    const missing: string[] = [];
    for (const hint of hintsOf(scenario)) {
      const check = hint.payload?.checkId;
      const subChecks = (hint.subSteps ?? [])
        .map(s => s.payload?.checkId)
        .filter((v): v is string => !!v);
      for (const id of [check, ...subChecks].filter((v): v is string => !!v)) {
        if (!stepIds.has(id)) missing.push(`步骤 ${hint.step} 引用了不存在的检查项 ${id}`);
      }
    }
    expect(missing).toEqual([]);
  });

  test.each(scenarios)('%s 的 procedure 设备都存在', (tag, scenario) => {
    const bad = (scenario.procedure?.steps ?? [])
      .filter(s => s.deviceId && !known(s.deviceId))
      .map(s => `${s.id} -> ${s.deviceId}`);
    expect(bad).toEqual([]);
  });

  test('五套课程都带独立检查项', () => {
    const byTag = Object.fromEntries(scenarios.map(([tag, scenario]) => [tag, (scenario.procedure?.steps ?? []).length]));
    for (const tag of ['S1', 'S2', 'S3', 'S4', 'S5']) {
      expect(`${tag}:${byTag[tag as keyof typeof byTag]}`).toMatch(/^S\d:[1-9]\d*$/);
    }
  });
});
