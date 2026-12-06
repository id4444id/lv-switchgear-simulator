import * as path from 'path';
import type { SafetyRegionView, SafetyTopologyView } from '../types';
import { loadFrontendPure } from './helpers/loadFrontendPure';
const { projectSafetyRegionDisplay } = loadFrontendPure('components/safety/safetyTopologyView.ts');
const React=require(path.resolve(__dirname,'../../../frontend/node_modules/react'));
const jsx=require(path.resolve(__dirname,'../../../frontend/node_modules/react/jsx-runtime'));
const server=require(path.resolve(__dirname,'../../../frontend/node_modules/react-dom/server'));
const { SafetyTopologyPanel }=loadFrontendPure('components/safety/SafetyTopologyPanel.tsx',{ 'react/jsx-runtime':jsx });
function region(): SafetyRegionView { return { regionId:'region', voltage:'LIVE', terminalVoltages:{ upstream:'LIVE', downstream:'UNKNOWN' }, reachableSources:[{ sourceId:'utility', sourceNodeId:'utility-node', certainty:'CONFIRMED', nodeIds:['utility-node','region-node'], edgeIds:['incoming'] },{ sourceId:'generator', sourceNodeId:'gen-node', certainty:'POSSIBLE', nodeIds:['gen-node','region-node'], edgeIds:['reverse-tie'] }], uncertainBoundaries:['sensor-x'], dependencyDeviceIds:['tie-x'], groundedBy:['earth-a','kit-b'], unknownGroundingIds:[], dangerousOverlap:true }; }
function view(value: SafetyRegionView = region()): SafetyTopologyView { return { configVersion:'v1', model:'TEACHING_REACHABILITY', limitations:['残余储能未覆盖'], regions:{ region:value } }; }
function render(props: Record<string,unknown> = {}) { return server.renderToStaticMarkup(React.createElement(SafetyTopologyPanel,props)); }
describe('WF25 pure area/path display (not SingleLine electrical semantics or page verification)',()=>{
  test('all sources, possible paths, grounding and dangerous overlap survive display without selecting one winner',()=>{
    const html=render({ actual:view() });
    for(const value of ['utility','generator','incoming','reverse-tie','可能可达','earth-a','kit-b','危险：','sensor-x','upstream','downstream']) expect(html).toContain(value);
    expect(html).toContain('safety-region-danger');
  });
  test('actual and candidate never fill one another; candidate result is visibly uncommitted',()=>{
    const actual=view(), candidate=view({ ...region(), voltage:'DEAD', reachableSources:[], groundedBy:[], dangerousOverlap:false, uncertainBoundaries:[] });
    const html=render({ actual,candidate });
    expect(html).toContain('当前实际投影'); expect(html).toContain('候选预检（尚未提交）'); expect(html).toContain('带电（模型事实）'); expect(html).toContain('模型未检出供电');
    expect(render({ candidate })).toContain('未知（缺少区域投影）');
    expect(render({ actual })).toContain('尚无候选投影');
  });
  test('unknown, possible feed and absent facts use uncertain tone; DEAD never becomes a safe/approved status',()=>{
    expect(projectSafetyRegionDisplay(undefined).tone).toBe('unknown');
    const r=region(); r.dangerousOverlap=false; expect(projectSafetyRegionDisplay(r).tone).toBe('unknown');
    r.voltage='DEAD'; r.reachableSources=[]; r.uncertainBoundaries=[];r.groundedBy=[];r.terminalVoltages={ point:'DEAD' };
    expect(projectSafetyRegionDisplay(r)).toMatchObject({ tone:'unverified',voltageLabel:'模型未检出供电；不是验电许可' });
    r.groundedBy=['earth']; expect(projectSafetyRegionDisplay(r).tone).toBe('grounded');
    r.unknownGroundingIds=['unknown-earth']; expect(projectSafetyRegionDisplay(r).tone).toBe('unknown'); expect(projectSafetyRegionDisplay(r).groundSummary).toContain('unknown-earth');
    expect(render()).toContain('安全状态未知');
  });
  test('configuration mismatch remains visible and missing candidate region is unknown instead of copying the actual region',()=>{
    const html=render({ actual:view(),candidate:{ configVersion:'v2',model:'TEACHING_REACHABILITY',limitations:['教学限制'],regions:{} } });
    expect(html).toContain('配置版本不同'); expect(html).toContain('未知（缺少区域投影）');
  });
  test('display projection neither mutates source paths nor changes existing SingleLine or region state',()=>{
    const actual=view(),candidate=view(),before=JSON.stringify({ actual,candidate });render({ actual,candidate });expect(JSON.stringify({ actual,candidate })).toBe(before);
  });
});
