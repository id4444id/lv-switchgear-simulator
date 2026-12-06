import * as fs from 'fs';
import * as path from 'path';
// Load the UI's pure interaction model without adding frontend files to the kernel build root.
const ts = require('typescript');
const source = fs.readFileSync(path.resolve(__dirname, '../../../frontend/src/hooks/rackingModel.ts'), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const model: any = {};
new Function('exports', js)(model);
const { advanceRacking, rackingAction, rackingTravel } = model;

test('逐档方向：分离到试验必须摇入，工作到试验必须摇出', () => {
  expect(rackingAction('DISCONNECTED', 'TEST')).toBe('RACK_IN');
  expect(rackingAction('TEST', 'CONNECTED')).toBe('RACK_IN');
  expect(rackingAction('CONNECTED', 'TEST')).toBe('RACK_OUT');
  expect(rackingAction('TEST', 'DISCONNECTED')).toBe('RACK_OUT');
  expect(rackingAction('DISCONNECTED', 'CONNECTED')).toBeNull();
  expect(rackingAction('TEST', 'TEST')).toBeNull();
});
test('反向手势抵消进度，不能用左右摇晃累计触发换档', () => {
  const first = advanceRacking('TEST', 0, 'CW', 90);
  expect(advanceRacking('TEST', first.progress, 'CCW', 90)).toEqual({ progress: 0, target: null });
  expect(advanceRacking('TEST', 135, 'CW', 45).target).toBe('CONNECTED');
  expect(advanceRacking('TEST', -135, 'CCW', 45).target).toBe('DISCONNECTED');
});
test('端点不能越界，非法手势不产生动作', () => {
  expect(advanceRacking('CONNECTED', 0, 'CW', 200).target).toBeNull();
  expect(advanceRacking('DISCONNECTED', 0, 'CCW', 200).target).toBeNull();
  expect(advanceRacking('TEST', 10, 'CW', NaN)).toEqual({ progress: 10, target: null });
});

test('中间行程只插值相邻档；反向退回、取消归零和端点均不越界', () => {
  expect(rackingTravel('CONNECTED', -90)).toEqual({ from: 'CONNECTED', to: 'TEST', fraction: .5 });
  expect(rackingTravel('TEST', -45)).toEqual({ from: 'TEST', to: 'DISCONNECTED', fraction: .25 });
  expect(rackingTravel('TEST', 90)).toEqual({ from: 'TEST', to: 'CONNECTED', fraction: .5 });
  expect(rackingTravel('TEST', 0).fraction).toBe(0);
  expect(rackingTravel('DISCONNECTED', -180).to).toBe('DISCONNECTED');
  expect(rackingTravel('CONNECTED', 180).to).toBe('CONNECTED');
});

// 参数化运行时必须与纯视觉插值分开；用实际Runner验证接点与档位。
import { ConfigLoader } from '../config';
import { ScenarioRunner } from '../engine/ScenarioRunner';

test.each([90, 360])('E-04 每档%i度：未到逻辑终点不改pos，视觉深度变化不改变一次接入', stageDegrees => {
  const loader = new ConfigLoader('./config-data'), topology = loader.loadTopology();
  const profiles = structuredClone(loader.loadDeviceProfiles(topology)!);
  const instance = profiles.instances.find(item => item.id === '1AA0')!;
  const profile = profiles.behaviors.find(item => item.id === instance.profileId)!;
  instance.overrides = { mechanism: { rackStageDegrees: stageDegrees, engageThreshold: 4 },
    visual: { ...profile.visual!, motion: { ...profile.visual!.motion!, bodyDepth: { CONNECTED: 0, TEST: .8, DISCONNECTED: 1.9 } } } };
  const runner = new ScenarioRunner({ topology, rules: loader.loadRules(), deviceProfiles: profiles, scenario: loader.loadScenario('S1_T1_MAINT_TO_T2') });
  const exec = (operation: string, extra: Record<string, unknown> = {}) => {
    const result = runner.executeAction({ type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation, ...extra } } as any);
    expect(result.success).toBe(true); return result;
  };
  expect(runner.executeAction({ type: 'BREAKER_OPEN', breakerId: '1AA0' }).success).toBe(true);
  exec('DOOR_OPEN'); exec('RACK_INSERT'); exec('RACK_READY'); exec('RACK_PULL', { amount: 4 }); exec('RACK_RELEASE');
  exec('RACK_TURN', { direction: 'CCW', amount: stageDegrees / 2 });
  expect(runner.getState().breakers['1AA0'].pos).toBe('CONNECTED');
  expect(runner.getState().breakers['1AA0'].engagement?.primary_clusters).toBe('ENGAGED');
  exec('RACK_TURN', { direction: 'CCW', amount: stageDegrees / 2 });
  expect(runner.getState().breakers['1AA0']).toMatchObject({ pos: 'TEST', contact: 'OPEN',
    engagement: { primary_clusters: 'DISENGAGED', secondary_control: 'ENGAGED' } });
  expect(runner.getState().cabinets!['1AA0'].racking.phase).toBe('POSITION_STOP');
});
