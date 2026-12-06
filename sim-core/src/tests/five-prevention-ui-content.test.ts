import * as path from 'path';
import type { EnabledSafetyState, FivePreventionConfig, FivePreventionEvaluation, SafetyAction } from '../types';
import { loadFrontendPure } from './helpers/loadFrontendPure';
const React = require(path.resolve(__dirname, '../../../frontend/node_modules/react'));
const jsx = require(path.resolve(__dirname, '../../../frontend/node_modules/react/jsx-runtime'));
const server = require(path.resolve(__dirname, '../../../frontend/node_modules/react-dom/server'));
const mocks = { react:React,'react/jsx-runtime': jsx };
const { FivePreventionPanel } = loadFrontendPure('components/safety/FivePreventionPanel.tsx', mocks);
const { SafetyActions } = loadFrontendPure('components/safety/SafetyActions.tsx', mocks);
const basis = { source: 'teaching' as const, referenceId: 'FP3.TEST', statement: '教学验电条件', verified: false };
function config(): FivePreventionConfig {
  return { version: 'test-v1', voltageDomains: [], terminals: [], regions: [], profiles: [{ id: 'fixed', kind: 'VIRTUAL_FIXED', label: '虚拟固定隔离柜', virtual: true, capabilities: { rackable: false, mainCanBreakLoad: true, isolationCanBreakLoad: false, earthingSwitch: true, portableEarth: true, compartmentAccess: true, keyExchange: false, closeAtTest: false, secondaryRequiredAtTest: false }, basis }], devices: [{ id: 'arbitrary-fixed', label: '教学甲柜', profileId: 'fixed', mainSwitchId: 'main-x', mainSwitchKind: 'switch_fixed_rotary', regionIds: ['region-x'], isolationDeviceIds: ['iso-x'], earthingDeviceIds: ['earth-x'], compartmentIds: ['room-x'] }], isolationDevices: [], earthingDevices: [], earthingPoints: [], voltageTestPoints: [], voltageTools: [{ id: 'test-tool', label: '教学验电器', voltageDomainIds: ['virtual'], requiredPhases: ['L1','L2','L3'], requiresPreCheck: true, requiresPostCheck: true, testDurationMs: 10, evidenceValidityMs: 500, basis }], portableEarths: [{ id: 'kit-x', label: '教学地线', voltageDomainIds: ['virtual'], phases: ['L1','L2','L3'], earthingPointIds: ['point-x'], groundFirst: true, conductorsFirstOnRemoval: true, requiresVoltageTest: true, basis }], compartments: [], doors: [], keys: [{ id:'key-x', initialLocation:'lock-other', lockIds:['lock-other'], releaseDependencies:[], basis }], keyExchanges: [], rules: [], tickets: [], couplingEdges: [] };
}
function state(): EnabledSafetyState {
  return { enabled: true, definitionVersion: 'test-v1', configDigest: 'test', isolationDevices: { 'iso-x': { id:'iso-x', position:'OPEN', auxiliaryPosition:'UNKNOWN', jammed:false, revision:1 } }, earthingDevices: {}, portableEarths: { 'kit-x': { id:'kit-x', groundEnd:'CONNECTED', groundPointId:'point-x', conductors:{ L1:{ state:'CONNECTED', earthingPointId:'point-x', regionId:'region-x' }, L2:{ state:'DISCONNECTED' } }, ownerId:'operator-a', workId:'work-a', revision:2 } }, compartments:{}, keys:{ 'key-x':{ id:'key-x', location:'lock-other', position:'LOCKED', lost:false, revision:1 } }, voltageTools:{}, regions:{}, observations:{}, voltageTests:{}, verifications:{}, permits:{}, faults:{}, incidents:[], pendingTasks:[] };
}
function render(overrides: Record<string, unknown> = {}) {
  return server.renderToStaticMarkup(React.createElement(FivePreventionPanel, { definition:config(), safety:state(), deviceId:'arbitrary-fixed', actions:[], onAction:jest.fn(), ...overrides }));
}
function evaluation(conclusion: FivePreventionEvaluation['conclusion']): FivePreventionEvaluation {
  const diagnostic = { ruleId:'rule-x', prevention:'FP3' as const, conclusion, reasonCode:'MISSING_TEST', message:'尚缺完整验电记录', deviceIds:['arbitrary-fixed'], regionIds:['region-x'], evidenceStatus:'MISSING' as const, basis };
  return { conclusion, primary:diagnostic, diagnostics:[diagnostic] };
}
function buttons(node: any): any[] {
  if (!node || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap(buttons);
  return [...(node.type === 'button' ? [node] : []), ...buttons(node.props?.children)];
}
describe('WF22/23 static content and pure callbacks (not browser/layout/real tool operation)', () => {
  test('old courses, missing state and unconfigured devices do not receive a five-prevention pass', () => {
    expect(render({ safety:{ enabled:false } })).toContain('本课程未启用五防');
    expect(render({ safety:{ enabled:false } })).not.toContain('允许');
    expect(render({ safety:undefined })).toContain('运行状态未知');
    expect(render({ definition:null })).toContain('定义缺失');
    expect(render({ deviceId:'1AA0' })).toContain('不适用');
  });
  test('virtual identity, unmodelled residual energy and independent physical/auxiliary positions are explicit', () => {
    const html = render();
    for (const text of ['虚拟教学设备','现场未核','残余储能','模型未覆盖','不能据此判定现场无电','当前隔离：分位；辅助观察：未知','当前接地：未知','未知（缺投影）','静态标注','分位 / 合位 / 中间位']) expect(html).toContain(text);
    expect(html).not.toContain('现场已确认');
    expect(html).not.toContain('摇架');
  });
  test('partial grounding and missing tool/conductor facts remain visible rather than defaulting safe', () => {
    const html = render();
    for (const text of ['接地端：已连接','L1：已连接','L2：未连接','L3：状态缺失（未知）','运行状态缺失，不能视为可用','work-a','尚无验电记录','key-x','lock-other','锁定']) expect(html).toContain(text);
    expect(html).not.toContain('记录有效');
  });
  test('diagnostics expose stable reasons, applicability, evidence scope and possible backfeed path', () => {
    const result = evaluation('UNKNOWN'); result.diagnostics[0].paths = [{ sourceId:'backup', sourceNodeId:'node', certainty:'POSSIBLE', nodeIds:['node'], edgeIds:['tie-x'] }];
    const html = render({ evaluation:result });
    for (const text of ['FP3 · 未知','MISSING_TEST','rule-x','缺少证据','教学规则','backup','可能可达','tie-x']) expect(html).toContain(text);
    expect(render({ evaluation:evaluation('NOT_APPLICABLE') })).toContain('判定：不适用');
  });
  test('actions use supplied protocol objects; missing/unknown/blocked/not-applicable/read-only/busy never dispatch', () => {
    const action: SafetyAction = { type:'EARTHING_CLOSE', earthingDeviceId:'earth-x' };
    for (const conclusion of [undefined,'UNKNOWN','BLOCK','NOT_APPLICABLE','ALLOW'] as const) {
      for (const guard of [{}, { busy:true }, { readOnly:true }]) {
        const onAction = jest.fn(); const option = { id:'close-earth', label:'合教学地刀', action, available:conclusion === 'ALLOW', result:conclusion ? { success:conclusion === 'ALLOW', allowed:conclusion === 'ALLOW', safety:evaluation(conclusion) } : undefined };
        const tree = SafetyActions({ actions:[option], onAction, ...guard }); const button = buttons(tree)[0];
        const allowed = conclusion === 'ALLOW' && !('busy' in guard) && !('readOnly' in guard);
        expect(Boolean(button.props.disabled)).toBe(!allowed);
        button.props.onClick();
        expect(onAction).toHaveBeenCalledTimes(allowed ? 1 : 0);
        if (allowed) expect(onAction).toHaveBeenCalledWith(action);
      }
    }
  });
  test('rendering never mutates the actual input projection or adds a voltage-test record', () => {
    const safety = state(), definition = config(); const before = JSON.stringify({ safety, definition });
    render({ safety, definition });
    expect(JSON.stringify({ safety, definition })).toBe(before);
    expect(safety.voltageTests).toEqual({});
  });
  test('blocked execution can be selected for read-only preview without invoking submission', () => {
    const action: SafetyAction = { type:'EARTHING_CLOSE', earthingDeviceId:'earth-x' };
    const onAction=jest.fn(),onPreview=jest.fn();
    const option={id:'blocked-earth',label:'合教学地刀',action,available:false,result:{success:false,allowed:false,safety:evaluation('BLOCK')}};
    const tree=SafetyActions({actions:[option],onAction,onPreview,busy:true,readOnly:true});
    const controls=buttons(tree);expect(controls[0].props.disabled).toBe(true);
    const preview=controls.find(button=>button.props['data-safety-preview']);expect(preview.props.disabled).toBeUndefined();
    preview.props.onClick();expect(onPreview).toHaveBeenCalledWith(action);expect(onAction).not.toHaveBeenCalled();
    const html=server.renderToStaticMarkup(React.createElement(SafetyActions,{actions:[option],onAction,onPreview}));
    expect(html).toContain('选择并预演');
  });

});
