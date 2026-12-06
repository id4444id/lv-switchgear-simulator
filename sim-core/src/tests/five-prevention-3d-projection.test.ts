import * as path from 'path';
import type { CompartmentDefinition, EnabledSafetyState, FivePreventionConfig, SafetyAction, SafetyDeviceProfile } from '../types';
import { loadFrontendPure } from './helpers/loadFrontendPure';
const { projectCabinet3D, compartmentPose, mechanismPose, projectEarthConnections3D } = loadFrontendPure('components/safety/safety3DView.ts');
const { submitSafetyActionOption } = loadFrontendPure('components/safety/safetyActionPreview.ts');
const React=require(path.resolve(__dirname,'../../../frontend/node_modules/react'));
const componentMocks={'../../bridge':{getSimBridge:()=>({})},'../../store/inspectionFocus':{useInspectionFocus:()=>null,selectInspectionFocus:()=>{}},react:{...React,useContext:()=>true,useRef:(value:unknown)=>({current:value}),useState:(value:unknown)=>[value,()=>{}],useMemo:(build:()=>unknown)=>build()},'@react-three/fiber':{useFrame:()=>{}},three:require(path.resolve(__dirname,'../../../frontend/node_modules/three'))};
const basis = { source:'teaching' as const, referenceId:'FP3.TEST', statement:'虚拟教学', verified:false };
function fixture(kind: SafetyDeviceProfile['kind'] = 'VIRTUAL_FIXED') {
  const compartment: CompartmentDefinition = { id:'room', deviceId:'renamed-device', label:'电缆室', accessibleRegionIds:['region'], doorId:'door', requiresIsolationDeviceIds:['iso'], requiresEarthing:true, requiresVoltageTest:true, shutterRequired:true, motionMs:100, basis };
  const definition: FivePreventionConfig = { version:'version-1', voltageDomains:[], terminals:[], regions:[], profiles:[{ id:'profile', label:'虚拟教学柜', kind, virtual:true, capabilities:{ rackable:kind==='VIRTUAL_TRUCK', mainCanBreakLoad:true, isolationCanBreakLoad:false, earthingSwitch:true, portableEarth:true, compartmentAccess:true, keyExchange:false, closeAtTest:false, secondaryRequiredAtTest:false }, basis }], devices:[{ id:'renamed-device', label:'无型号教学柜', profileId:'profile', mainSwitchId:'main', mainSwitchKind:'breaker', regionIds:['region'], isolationDeviceIds:['iso'], earthingDeviceIds:['earth'], compartmentIds:['room'] }], isolationDevices:[], earthingDevices:[], earthingPoints:[{ id:'point', regionId:'region', voltageDomainId:'virtual', phases:['L1','L2','L3'], basis }], voltageTestPoints:[], voltageTools:[], portableEarths:[{ id:'kit', label:'地线', voltageDomainIds:['virtual'], phases:['L1','L2','L3'], earthingPointIds:['point'], groundFirst:true, conductorsFirstOnRemoval:true, requiresVoltageTest:true, basis }], compartments:[compartment], doors:[], keys:[], keyExchanges:[], rules:[], tickets:[], couplingEdges:[] };
  const safety: EnabledSafetyState = { enabled:true, definitionVersion:'version-1', configDigest:'digest', isolationDevices:{ iso:{ id:'iso', position:'OPEN', auxiliaryPosition:'UNKNOWN', jammed:false, revision:1 } }, earthingDevices:{ earth:{ id:'earth', position:'OPEN', auxiliaryPosition:'UNKNOWN', revision:1 } }, portableEarths:{ kit:{ id:'kit', groundEnd:'CONNECTED', groundPointId:'point', conductors:{ L1:{ state:'CONNECTED', earthingPointId:'point', regionId:'region' }, L2:{ state:'CONNECTED', earthingPointId:'outside', regionId:'other-region' } }, ownerId:'actor', workId:'work', revision:1 } }, compartments:{ room:{ id:'room', door:'OPEN', locked:false, occupantIds:[], shutter:'CLOSED', revision:1 } }, keys:{}, voltageTools:{}, regions:{}, observations:{}, voltageTests:{}, verifications:{}, permits:{}, faults:{}, incidents:[], pendingTasks:[] };
  return { definition, safety, deviceId:'renamed-device' };
}
function expanded(node: any): any[] {
  if (!node || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap(expanded);
  if (typeof node.type === 'function') return expanded(node.type(node.props));
  return [node,...expanded(node.props?.children)];
}
describe('WF24 pure 3D projection contracts (no Canvas/browser/layout claim)', () => {
  test('arbitrary device IDs preserve three configured virtual kinds; disabled/missing/mismatched facts do not render a ready cabinet', () => {
    for (const kind of ['VIRTUAL_TRUCK','VIRTUAL_FIXED','VIRTUAL_RING'] as const) expect(projectCabinet3D(fixture(kind))).toMatchObject({ status:'READY', profile:{ kind, virtual:true } });
    expect(projectCabinet3D({ ...fixture(), safety:{ enabled:false } }).status).toBe('DISABLED');
    expect(projectCabinet3D({ ...fixture(), safety:undefined }).status).toBe('UNKNOWN');
    const input=fixture(); input.safety.definitionVersion='wrong'; expect(projectCabinet3D(input).status).toBe('UNKNOWN');
    expect(projectCabinet3D({ ...fixture(), deviceId:'1AA0' }).status).toBe('NOT_APPLICABLE');
  });
  test('door and shutter are independent actual facts; absent shutter is UNKNOWN, never inferred closed from truck position', () => {
    const input=fixture('VIRTUAL_TRUCK'), definition=input.definition.compartments[0], state=input.safety.compartments.room;
    expect(compartmentPose(definition,state)).toMatchObject({ door:'OPEN', shutter:'CLOSED' });
    state.door='CLOSED'; state.shutter='OPEN'; expect(compartmentPose(definition,state)).toMatchObject({ door:'CLOSED', shutter:'OPEN' });
    delete state.shutter; expect(compartmentPose(definition,state).shutter).toBe('UNKNOWN');
    expect(compartmentPose({ ...definition, shutterRequired:false },state).shutter).toBeNull();
    expect(compartmentPose(definition,undefined)).toMatchObject({ door:'UNKNOWN', shutter:'UNKNOWN', locked:'UNKNOWN', occupants:null });
  });
  test('moving/intermediate/unknown mechanisms are visually uncertain rather than snapped to a final safe endpoint', () => {
    const open=mechanismPose('OPEN'), closed=mechanismPose('CLOSED');
    for (const position of ['MOVING','INTERMEDIATE','UNKNOWN',undefined]) {
      const pose=mechanismPose(position); expect(pose.uncertain).toBe(true); expect(pose.angle).not.toBe(open.angle); expect(pose.angle).not.toBe(closed.angle);
    }
  });
  test('partial connected ground paths survive projection; external and missing phases never gain fictitious local clamp endpoints', () => {
    const input=fixture(), before=JSON.stringify(input), result=projectEarthConnections3D(input)[0];
    expect(result).toMatchObject({ groundEnd:'CONNECTED', ownerId:'actor', workId:'work' });
    expect(result.phases[0]).toMatchObject({ phase:'L1', state:'CONNECTED', external:false }); expect(result.phases[0].end).not.toBeNull();
    expect(result.phases[1]).toMatchObject({ phase:'L2', state:'CONNECTED', external:true, end:null });
    expect(result.phases[2]).toMatchObject({ phase:'L3', state:'UNKNOWN', end:null });
    expect(JSON.stringify(input)).toBe(before);
    delete input.safety.portableEarths.kit.groundPointId; expect(projectEarthConnections3D(input)[0].groundConnectionEnd).toBeNull();
  });
  test('3D dispatch follows authoritative formal preview, permits legal N/A risk reduction and blocks unavailable/busy/readOnly', () => {
    const action: SafetyAction={ type:'EARTHING_CLOSE', earthingDeviceId:'earth' };
    const callback=jest.fn(), context={ onAction:callback };
    for (const conclusion of ['BLOCK','UNKNOWN','NOT_APPLICABLE',undefined]) expect(submitSafetyActionOption({ id:'x', label:'合地刀', action, available:false, result:conclusion ? { success:false, allowed:false, safety:{ conclusion, diagnostics:[] } } : undefined },context)).toBe(false);
    const option={ id:'x', label:'合地刀', action, available:true, result:{ success:true, allowed:true, safety:{ conclusion:'ALLOW', diagnostics:[] } } };
    expect(submitSafetyActionOption(option,{ ...context, busy:true })).toBe(false);
    expect(submitSafetyActionOption(option,{ ...context, readOnly:true })).toBe(false);
    expect(callback).not.toHaveBeenCalled(); expect(submitSafetyActionOption(option,context)).toBe(true); expect(callback).toHaveBeenCalledWith(action);
    expect(submitSafetyActionOption({ ...option, result:{ success:false, allowed:false, safety:{ conclusion:'UNKNOWN', diagnostics:[] } } },context)).toBe(false);
    expect(submitSafetyActionOption({ ...option, result:{ success:true, allowed:true, safety:{ conclusion:'NOT_APPLICABLE', diagnostics:[] } } },context)).toBe(true);
  });
  test('actual component tree keeps outside-device controls out and forwards selection without submitting a domain action', () => {
    const jsx=require(path.resolve(__dirname,'../../../frontend/node_modules/react/jsx-runtime'));
    const { VirtualHVCabinet }=loadFrontendPure('components/topology/cabinets/VirtualHVCabinet.tsx',{ ...componentMocks,'react/jsx-runtime':jsx, '@react-three/drei':{ Html:'mock-html',Line:'mock-line' } });
    const onAction=jest.fn(), onSelect=jest.fn(), input=fixture();
    const actions=[{ id:'own', label:'本柜开门', action:{ type:'COMPARTMENT_OPEN',compartmentId:'room' },available:true,result:{ success:true,allowed:true,safety:{ conclusion:'ALLOW',diagnostics:[] } } },{ id:'outside',label:'相邻柜开门',action:{ type:'COMPARTMENT_OPEN',compartmentId:'other' },available:true,result:{ success:true,allowed:true,safety:{ conclusion:'ALLOW',diagnostics:[] } } }];
    const nodes=expanded(VirtualHVCabinet({ ...input,actions,onAction,onSelect,selected:true }));
    const menus=nodes.filter(node=>node.type==='details' && node.props.className==='safety-controls-3d');
    expect(menus.length).toBeGreaterThan(0);
    expect(menus.every(node=>node.props.name==='scene-safety-actions')).toBe(true);
    const buttons=nodes.filter(node=>node.type==='button');
    expect(buttons.some(node=>node.props.children==='相邻柜开门')).toBe(false);
    buttons.find(node=>node.props['aria-label']==='选择无型号教学柜').props.onClick({ stopPropagation:jest.fn() });
    expect(onSelect).toHaveBeenCalledWith('renamed-device'); expect(onAction).not.toHaveBeenCalled();
    buttons.find(node=>node.props.children==='本柜开门').props.onClick(); expect(onAction).toHaveBeenCalledWith(actions[0].action);
  });
  test('selected identity shares one heading and unselected cabinets retain unknown observations', () => {
    const jsx=require(path.resolve(__dirname,'../../../frontend/node_modules/react/jsx-runtime'));
    const { VirtualHVCabinet }=loadFrontendPure('components/topology/cabinets/VirtualHVCabinet.tsx',{ ...componentMocks,'react/jsx-runtime':jsx, '@react-three/drei':{ Html:'mock-html',Line:'mock-line' } });
    const props={...fixture(),actions:[],onAction:jest.fn()};
    const selected=expanded(VirtualHVCabinet({...props,selected:true}));
    const heading=selected.find(node=>node.props?.className==='safety-cabinet-heading');
    expect(heading.props['data-selected']).toBe(true);
    expect(expanded(heading).some(node=>node.type==='button' && node.props['aria-pressed']===true)).toBe(true);
    expect(JSON.stringify(heading.props.children)).toContain('残余储能未覆盖');
    const unselected=expanded(VirtualHVCabinet({...props,selected:false}));
    expect(JSON.stringify(unselected.map(node=>node.props?.text ?? node.props?.children).filter(value=>typeof value==='string'))).toContain('未知');
  });
});
