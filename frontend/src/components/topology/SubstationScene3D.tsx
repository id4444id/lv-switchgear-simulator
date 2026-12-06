import './sceneGuide.css';
import {deviceOperations} from '../../animation/deviceOperation';
import { SafetyScenePanelTarget } from '../safety/SafetyScenePanelTarget';
import { SceneRendererLifetime } from './SceneRendererLifetime';
import { getSceneGraphicsPolicy } from './sceneGraphics';
import {DiagnosticPoints3D} from './DiagnosticPoints3D';
import {createSupplyObservationFocus} from './supplyObservationFocus';
import { getSimBridge } from '../../bridge';
/**
 * 3D 配电室场景 - 基于真实负荷表精确建模
 * 布局：左上3# | 右上2# | 左下4# | 右下1#
 *
 * 重构版本：使用拆分组件和外部配置
 */

import type { SafetyAction } from 'lv-switchgear-sim-core';
import type { SafetyWorkspaceProjection } from '../../bridge/SimBridge';
import { VirtualHVCabinet } from './cabinets/VirtualHVCabinet';
import type { CabinetFocus } from '../../config/cabinetMotion';
import { Suspense, useState, useMemo, useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { Canvas, events as pointerEvents } from '@react-three/fiber';

// 配置
import {
    QUADRANTS,
    T1_CABINETS,
    T2_CABINETS,
    T3_CABINETS,
    T4_CABINETS,
    getAllCabinets,
    isControllableCabinet,
} from '../../config';

// 类型
import type { BreakerState, SwitchState, ATSState, NodeState, Action, ActionResult, TeachingVisual } from '../../types';

// 拆分组件
import { QuadrantRenderer } from './QuadrantRenderer';
import {SupplyObservationsDock} from './SupplyObservations3D';
import {projectSupplyObservations} from './supplyObservationProjection';
import { TieLine3D } from './TieLineSystem';
import { TransformerSupplyLabels3D } from './TransformerSupplyLabels3D';
import { SingleLine2D } from './SingleLine2D';
import { Floor, Lighting, GuideArrow } from './SceneHelpers';

// 其他组件
import { DeviceWorkspace, DevicePicker } from '../training/DeviceWorkspace';
import { FirstPersonController, FirstPersonCrosshair } from './FirstPersonController';
import { CabinetInterior3D } from './CabinetInterior3D';
import { DemoCameraController } from './DemoCameraController';
import { demoFocusForAction, worldFocusPoint, type DemoStepInstruction } from './demoFocus';
import { DemoStepMarkers3D } from './DemoStepMarkers3D';
import { VirtualTeachingCard } from '../training/VirtualTeachingCard';

// ============ 类型 ============
interface SubstationSceneProps {
    nodes: Record<string, NodeState>;
    breakers: Record<string, BreakerState>;
    switches: Record<string, SwitchState>;
    ats: Record<string, ATSState>;
    selectedDeviceId: string | null;
    onDeviceSelect: (deviceId: string | null) => void;
    onAction: (action: Action) => ActionResult | void;
    currentStepDevice?: string | null;
    currentStepAction?: string | null;
    demoMode?: boolean;
    guideEnabled?: boolean;
    hasOperationGuide?: boolean;
    guideRequest?: {deviceId:string;sequence:number};
    guideInstructionId?: string;
    demoPlaying?: boolean;
    demoHolding?: boolean;
    demoSpeed?: 'slow' | 'normal' | 'fast';
    currentStepTitle?: string;
    currentStepInstructions?: DemoStepInstruction[];
    /** 演示工作区：实体柜 / 独立检查 / 物业服务 / 虚拟教学支路。 */
    workspaceKind?: 'device' | 'check' | 'service' | 'virtual';
    virtualDeviceId?: string | null;
    onOpenMonitor?: () => void;
    safetyWorkspace?: SafetyWorkspaceProjection;
    onSafetyAction?: (action: SafetyAction) => void;
    teachingVisual?: TeachingVisual | null;
}

// ============ 获取设备位置和朝向 ============
interface DevicePositionInfo {
    position: [number, number, number];
    rotationY: number; // 柜体朝向（弧度）
}

function getDevicePosition(deviceId: string): DevicePositionInfo | null {
    const all = [
        { q: QUADRANTS.T1, cabs: T1_CABINETS, rotY: 0 },
        { q: QUADRANTS.T2, cabs: T2_CABINETS, rotY: Math.PI },
        { q: QUADRANTS.T3, cabs: T3_CABINETS, rotY: Math.PI },
        { q: QUADRANTS.T4, cabs: T4_CABINETS, rotY: 0 },
    ];
    for (const { q, cabs, rotY } of all) {
        const c = cabs.find(x => x.id === deviceId);
        if (c) {
            // 柜体在象限组内使用 adjustedDx，组再旋转 180°；两次反转相抵，
            // 世界 x 始终是 q.cx + c.dx。旧实现把局部 adjustedDx 当世界坐标，
            // 使 T2/T3 的镜头、悬浮编号和联络线整体偏一个柜距。
            return {
                position: [q.cx + c.dx, 0, q.cz],
                rotationY: rotY
            };
        }
    }
    return null;
}

// ============ 主场景 ============
export function SubstationScene3D({
    nodes, breakers, switches, ats, selectedDeviceId, onDeviceSelect, onAction,
    currentStepDevice, currentStepAction, demoMode = false, safetyWorkspace, onSafetyAction, guideEnabled = true, guideRequest, guideInstructionId, hasOperationGuide = false, teachingVisual = null,
    demoPlaying = false, demoHolding = false, demoSpeed = 'normal', currentStepTitle, currentStepInstructions = [],
    workspaceKind = 'device', virtualDeviceId = null, onOpenMonitor,
}: SubstationSceneProps) {
    const edgeViews = getSimBridge().getPowerFlowView()?.edges ?? new Map();
    const observationBridge=getSimBridge();
    const [graphics] = useState(getSceneGraphicsPolicy);
    const safetyPanelTarget=useRef<HTMLDivElement>(null!);
    const [safetyPanelReady,setSafetyPanelReady]=useState(false);
    const setSafetyPanelTarget=useCallback((element:HTMLDivElement|null)=>{
        // Keep only the clearable ref in bridged context, never the HTMLElement in state.
        safetyPanelTarget.current=element!;
        setSafetyPanelReady(element!==null);
    },[]);
    const [supplyFocusController]=useState(()=>createSupplyObservationFocus());
    const observedSupply=projectSupplyObservations({nodes,gen:observationBridge.getState().gen,services:observationBridge.getServices()});
    const observationSession=observationBridge.getDiagnosticSessionKey().split('/').slice(1).join('/');
    const safetyPositions = new Map<string, DevicePositionInfo>((safetyWorkspace?.runtime.enabled ? safetyWorkspace.runtime.deviceIds : []).map((id, index, ids) =>
        [id, { position: [(index - (ids.length - 1) / 2) * 2.4, 0, 8], rotationY: 0 }]));
    const guidanceAllowed=guideEnabled&&observationBridge.getMode()!=='exam';
    const guideDevice=guidanceAllowed?currentStepDevice:null;
    const currentPos = guideDevice ? safetyPositions.get(guideDevice) ?? getDevicePosition(guideDevice) : null;
    const demoFocus = demoFocusForAction(currentStepAction);
    const guideDeviceInfo = guideDevice ? safetyPositions.get(guideDevice) ?? getDevicePosition(guideDevice) : null;
    const demoFocusWorld = guideDeviceInfo ? worldFocusPoint(guideDeviceInfo.position, guideDeviceInfo.rotationY, demoFocus.point) : null;
    const hasBreakerDetail = !!guideDevice && !!breakers[guideDevice] && !!getAllCabinets().find(item => item.id === guideDevice && isControllableCabinet(item.type));
    const activeInstructionIndex = currentStepInstructions.findIndex(item => item.id === guideInstructionId);
    const actionNumber = activeInstructionIndex >= 0 ? activeInstructionIndex + 1 : undefined;
    const actionTotal = currentStepInstructions.length || undefined;
    const nonDeviceWorkspace = workspaceKind !== 'device';
    const [following,setFollowing]=useState(true);
    const [cameraRequest,setCameraRequest]=useState(0);
    const [guidedDevice,setGuidedDevice]=useState<string|null>(null);
    const [guideMessage,setGuideMessage]=useState('');
    const [focusOverride,setFocusOverride]=useState<{point:[number,number,number];distance:number;side?:number}|null>(null);
    const [syncPhase,setSyncPhase]=useState<'idle'|'hold'|'syncing'|'ready'|'paused'>('idle');
    const guideReceipt=useRef(''),autoReceipt=useRef(''),fastReceipt=useRef(''),closeupReceipt=useRef('');
    useEffect(()=>{
        let cancelled=false;queueMicrotask(()=>{if(!cancelled){setFollowing(true);setGuidedDevice(null);setGuideMessage('');}});
        return()=>{cancelled=true;};
    },[observationSession]);
    const pauseFollowing=useCallback(()=>setFollowing(false),[]);
    const [showLabels, setShowLabels] = useState(false);
    const [showSingleLine, setShowSingleLine] = useState(false);
    const [focusView, setFocusView] = useState(false);
    const [zone, setZone] = useState<keyof typeof QUADRANTS | ''>('');
    const viewportRef = useRef<HTMLDivElement>(null);
    const consoleRef = useRef<HTMLDivElement>(null!);
    const [lookError, setLookError] = useState('');
    const [focusPart, setFocusPart] = useState<CabinetFocus>('whole');
    const [cameraRevision, setCameraRevision] = useState(0);
    // 第一人称模式状态（先声明，供下方切换视图时中断旧动作的效果使用）
    const [viewMode, setViewMode] = useState<'orbit' | 'firstPerson'>('orbit');
    const [fpTargetDevice, setFpTargetDevice] = useState<string | null>(null);
    const demoOrbitCloseup = demoMode && !nonDeviceWorkspace && following && demoSpeed !== 'fast' && viewMode === 'orbit' && !!guideDevice && !!demoFocusWorld && !hasBreakerDetail;


    // 操作面板状态
    const [panelDevice, setPanelDevice] = useState<string | null>(null);
    const safetySelected = !!selectedDeviceId && safetyPositions.has(selectedDeviceId);
    const focusDevice = safetySelected ? selectedDeviceId : panelDevice || selectedDeviceId || guideDevice;
    // 切换焦点设备或切换视图时，中断尚未提交的旧动作，避免旧回调落到新视图/新会话
    useEffect(() => { getSimBridge().interruptPendingActions(); }, [focusDevice, viewMode, focusPart, fpTargetDevice]);
    // Publish only session and selection for this read-only UI focus; Html claims its mounted summary.
    useEffect(() => {supplyFocusController.commitScene(observationSession,selectedDeviceId ?? panelDevice,viewportRef.current,viewMode==='orbit');},[supplyFocusController,observationSession,selectedDeviceId,panelDevice,viewMode,cameraRevision,focusDevice,focusPart,fpTargetDevice]);
    useEffect(()=>()=>supplyFocusController.dispose(),[supplyFocusController]);
    const focusPosition = focusDevice ? safetyPositions.get(focusDevice) ?? getDevicePosition(focusDevice) : null;
    useEffect(() => {
        if (!safetySelected || (viewMode === 'orbit' && !panelDevice)) return;
        let cancelled = false;
        queueMicrotask(() => { if (!cancelled) { setViewMode('orbit'); setFpTargetDevice(null); setPanelDevice(null); } });
        return () => { cancelled = true; };
    }, [safetySelected, viewMode, panelDevice]);
    // 新会话/重置后不保留上一会话的柜前特写和子动作镜头。
    useEffect(() => {
        let cancelled = false;
        queueMicrotask(() => { if (!cancelled) { setFocusOverride(null);setSyncPhase('idle');setViewMode('orbit');setFpTargetDevice(null);setPanelDevice(null);setFocusPart('whole'); } });
        return () => { cancelled = true; };
    }, [observationSession]);
    // 检查/服务/虚拟支路步骤没有单一实体柜：清掉上一台设备的面板和柜前特写，避免右栏继续显示 2AA5。
    useEffect(() => {
        if (!nonDeviceWorkspace) return;
        let cancelled = false;
        queueMicrotask(() => {
            if (cancelled) return;
            setPanelDevice(null); setFpTargetDevice(null); setViewMode('orbit'); setFocusOverride(null); setFocusView(false); setZone('');
            setGuideMessage(workspaceKind === 'virtual' ? '虚拟教学支路：状态见右侧卡片' : workspaceKind === 'check' ? '独立检查：已在左侧定位本项检查' : '物业服务：已在监测页定位');
        });
        return () => { cancelled = true; };
    }, [nonDeviceWorkspace, workspaceKind]);
    useEffect(() => {
        const error = () => setLookError('环顾未能启用，可继续使用部件特写和面板操作。');
        const change = () => { if (document.pointerLockElement) setLookError(''); };
        document.addEventListener('pointerlockerror', error);
        document.addEventListener('pointerlockchange', change);
        return () => { document.removeEventListener('pointerlockerror', error); document.removeEventListener('pointerlockchange', change); };
    }, []);


    useEffect(() => {
        // Read all rectangles first, then apply visibility, avoiding interleaved layout work.
        const declutter = () => {
            const root = viewportRef.current;
            if (!root) return;
            const bounds = root.getBoundingClientRect();
            const entries = Array.from(root.querySelectorAll<HTMLElement>('.scene-label'))
                .map(el => ({ el, rect: el.getBoundingClientRect(), priority: el.classList.contains('highlighted') ? 3 : el.classList.contains('primary-label') ? 2 : 1 }))
                .sort((a, b) => b.priority - a.priority);
            const accepted: DOMRect[] = [];
            for (const { el, rect } of entries) {
                const visible = rect.width > 0 && rect.height > 0 && rect.left >= bounds.left && rect.right <= bounds.right && rect.top >= bounds.top && rect.bottom <= bounds.bottom
                    && !accepted.some(other => rect.left < other.right + 5 && rect.right + 5 > other.left && rect.top < other.bottom + 4 && rect.bottom + 4 > other.top);
                el.style.visibility = visible ? 'visible' : 'hidden';
                if (visible) accepted.push(rect);
            }
        };
        const timer = setInterval(declutter, 150);
        return () => clearInterval(timer);
    }, []);

    // 获取第一人称目标设备信息
    const fpDeviceInfo = useMemo(() => {
        if (!fpTargetDevice || !breakers[fpTargetDevice]) return null;
        const allCabinets = getAllCabinets();
        const cab = allCabinets.find(c => c.id === fpTargetDevice);
        if (!cab) return null;
        const posInfo = getDevicePosition(fpTargetDevice);
        if (!posInfo) return null;
        return {
            deviceId: cab.id,
            label: cab.label,
            position: posInfo.position,
            rotationY: posInfo.rotationY,
            state: breakers[cab.id]
        };
    }, [fpTargetDevice, breakers]);

    // 处理柜体点击
    const handleCabinetClick = useCallback((deviceId: string, cabType: string) => {
        setFollowing(false);
        onDeviceSelect(deviceId);
        if (isControllableCabinet(cabType as Parameters<typeof isControllableCabinet>[0])) {
            setPanelDevice(deviceId);
        }
    }, [onDeviceSelect, setPanelDevice]);

    // 进入第一人称模式
    const handleEnterFirstPerson = useCallback((deviceId: string) => {
        setFollowing(false);setFocusPart('whole');setFocusOverride(null); setLookError('');
        setFpTargetDevice(deviceId);
        setViewMode('firstPerson');
        setPanelDevice(null);
    }, [setPanelDevice]);

    // 退出第一人称模式；用户主动退出即暂停自动跟随，避免下一拍又被拉回柜前。
    const handleExitFirstPerson = useCallback(() => {
        setFollowing(false);setFocusOverride(null);
        setViewMode('orbit');
        setFpTargetDevice(null);
    }, []);

    const handleSafetySelect = useCallback((id: string | null) => {
        if(id===selectedDeviceId&&viewMode==='orbit'&&!panelDevice)return;
        setFollowing(false);handleExitFirstPerson(); setPanelDevice(null); onDeviceSelect(id);
        setZone(''); setFocusView(!!id); setCameraRevision(revision => revision + 1);
    }, [handleExitFirstPerson, onDeviceSelect,setPanelDevice,selectedDeviceId,viewMode,panelDevice]);

    const leaseBusy=useSyncExternalStore(deviceOperations.subscribe,()=>[selectedDeviceId,panelDevice,fpTargetDevice,guideDevice].some(id=>!!id&&deviceOperations.getSnapshot(id).busy));
    const activeRacking=focusDevice?observationBridge.getState().cabinets?.[focusDevice]?.racking.phase:undefined;
    const navigationBusy=activeRacking==='ROTATING'||activeRacking==='PULLING'||leaseBusy||!!safetyWorkspace?.busy||(safetyWorkspace?.runtime.state.enabled&&safetyWorkspace.runtime.state.pendingTasks.length>0);
    const navigateToGuide=useCallback((id:string)=>{
        if(!guidanceAllowed)return false;
        if(navigationBusy){setGuideMessage('当前动作进行中，完成后再定位；不会中断已开始的操作。');return false;}
        const cabinet=getAllCabinets().find(item=>item.id===id&&isControllableCabinet(item.type));
        const virtual=safetyWorkspace?.runtime.deviceIds.includes(id);
        if(!cabinet&&!virtual){setPanelDevice(null);onDeviceSelect(null);setViewMode('orbit');setFpTargetDevice(null);setFocusOverride(null);setFocusView(false);setZone('');setGuideMessage('本步骤在虚拟教学支路/工作台完成；状态见右侧卡片。');return true;}
        if(document.pointerLockElement)document.exitPointerLock();
        setViewMode('orbit');setFpTargetDevice(null);setFocusOverride(null);setZone('');setFocusView(true);
        onDeviceSelect(id);setPanelDevice(cabinet?id:null);setGuidedDevice(id);setCameraRequest(value=>value+1);
        setGuideMessage(`已定位 ${id}`);return true;
    },[guidanceAllowed,navigationBusy,onDeviceSelect,safetyWorkspace?.runtime.deviceIds,setPanelDevice]);
    const requestedDevice=guideRequest?.deviceId,requestedSequence=guideRequest?.sequence;
    useEffect(()=>{
        if(!guidanceAllowed||!requestedDevice||requestedSequence===undefined)return;
        const key=`${observationSession}/${requestedSequence}/${requestedDevice}`;
        if(guideReceipt.current===key)return;
        let cancelled=false;queueMicrotask(()=>{if(!cancelled&&navigateToGuide(requestedDevice)){guideReceipt.current=key;setFollowing(demoMode);}});
        return()=>{cancelled=true;};
    },[guidanceAllowed,requestedDevice,requestedSequence,observationSession,navigateToGuide,demoMode]);
    // 暂停/未播放时的步骤跟随：只打开面板和柜前宽景，不自动进入柜前特写。
    useEffect(()=>{
        if(!guidanceAllowed||!demoMode||nonDeviceWorkspace||!following||!guideDevice||demoPlaying||navigationBusy)return;
        if(viewMode!=='orbit')return;
        const key=`${observationSession}/${guideDevice}`;if(autoReceipt.current===key)return;
        let cancelled=false;queueMicrotask(()=>{if(!cancelled&&navigateToGuide(guideDevice))autoReceipt.current=key;});
        return()=>{cancelled=true;};
    },[guidanceAllowed,demoMode,nonDeviceWorkspace,following,guideDevice,demoPlaying,navigationBusy,observationSession,navigateToGuide,viewMode]);

    // 正常/慢速示范：先保持上一动作的画面，再把镜头送到当前子动作的部件；
    // 断路器进入柜前特写，固定式开关/ATS 用轨道特写。
    useEffect(()=>{
        if(!guidanceAllowed||!demoMode||nonDeviceWorkspace||!following||!guideDevice||!demoPlaying||demoSpeed==='fast'||navigationBusy)return;
        const key=`${observationSession}/${guideInstructionId??guideDevice}/${currentStepAction??''}/${demoSpeed}`;
        if(closeupReceipt.current===key)return;
        const focus=demoFocusForAction(currentStepAction);
        let cancelled=false;
        queueMicrotask(()=>{
            if(cancelled)return;
            if(hasBreakerDetail){
                const part:CabinetFocus=focus.kind==='switch'||focus.kind==='ats'?'whole':focus.kind;
                setPanelDevice(null);onDeviceSelect(guideDevice);
                setGuidedDevice(guideDevice);setFocusOverride({point:focus.point,distance:focus.distance,side:focus.side});
                setViewMode('firstPerson');setFpTargetDevice(guideDevice);setFocusPart(part);
                setZone('');setFocusView(false);
                setGuideMessage(`演示特写：${focus.label}`);
            }else if(navigateToGuide(guideDevice)&&demoFocusWorld){
                setFocusOverride({point:demoFocusWorld,distance:focus.distance,side:focus.side});
            }
            closeupReceipt.current=key;
        });
        return ()=>{cancelled=true;};
    },[guidanceAllowed,demoMode,nonDeviceWorkspace,following,guideDevice,demoPlaying,demoSpeed,navigationBusy,observationSession,guideInstructionId,currentStepAction,hasBreakerDetail,navigateToGuide,demoFocusWorld,onDeviceSelect]);

    // 快速示范保持原来的全景跟随，长课程的镜头飞行不拖慢执行。
    useEffect(()=>{
        if(!guidanceAllowed||!demoMode||nonDeviceWorkspace||!following||!guideDevice||demoSpeed!=='fast'||navigationBusy)return;
        const key=`${observationSession}/${guideDevice}`;if(fastReceipt.current===key)return;
        let cancelled=false;queueMicrotask(()=>{if(!cancelled&&navigateToGuide(guideDevice))fastReceipt.current=key;});
        return()=>{cancelled=true;};
    },[guidanceAllowed,demoMode,nonDeviceWorkspace,following,guideDevice,demoSpeed,navigationBusy,observationSession,navigateToGuide]);

    // 画面同步提示：动作提交后先保持上一画面，再标记镜头切换，最后显示已同步。
    useEffect(()=>{
        let cancelled=false;
        const phase=(value:'idle'|'hold'|'syncing'|'ready'|'paused')=>queueMicrotask(()=>{if(!cancelled)setSyncPhase(value);});
        if(!demoMode){phase('idle');return()=>{cancelled=true;};}
        if(!following){phase('paused');return()=>{cancelled=true;};}
        if(demoHolding){phase('hold');return()=>{cancelled=true;};}
        // 独立检查/母线确认步骤没有单一设备，仍是有效的一步，不能显示“等待步骤”。
        if(!guideDevice){phase('ready');return()=>{cancelled=true;};}
        if(demoSpeed==='fast'){phase('ready');return()=>{cancelled=true;};}
        phase('syncing');
        const timer=window.setTimeout(()=>setSyncPhase('ready'),800);
        return()=>{cancelled=true;window.clearTimeout(timer);};
    },[demoMode,demoHolding,following,guideDevice,demoPlaying,demoSpeed,guideInstructionId,currentStepAction,observationSession]);

    // 切换操作面板（F键触发）
    const handleTogglePanel = useCallback(() => {
        if (fpTargetDevice) {
            setPanelDevice(prev => prev ? null : fpTargetDevice);
        }
    }, [fpTargetDevice, setPanelDevice]);

    // 第一人称模式标记 - 用于子组件判断是否需要特殊处理 raycast
    // 注意：R3F Canvas 的 events prop 需要返回完整的 EventManager 对象
    // 我们不使用 events prop，而是在第一人称组件内部处理 raycast 逻辑

    return (
        <div className={`scene-container ${panelDevice ? 'panel-open' : ''}`}>
            {guidanceAllowed&&(!hasOperationGuide||demoMode||navigationBusy||guideMessage.includes('没有可定位'))&&<div className="scene-guide-bar" aria-label="三维操作定位">
                {!hasOperationGuide&&<button className="scene-guide-primary" disabled={!guideDevice||navigationBusy} onClick={()=>{if(guideDevice&&navigateToGuide(guideDevice)){autoReceipt.current=`${observationSession}/${guideDevice}`;setFollowing(demoMode);}}}>前往当前操作设备{guideDevice?` · ${guideDevice}`:''}</button>}
                {demoMode&&workspaceKind==='device'&&<button aria-pressed={following} onClick={()=>{if(following)setFollowing(false);else{autoReceipt.current='';fastReceipt.current='';closeupReceipt.current='';setCameraRequest(value=>value+1);setFollowing(true);}}}>{following?'暂停视角跟随':'恢复步骤跟随'}</button>}
                <span role="status">{navigationBusy?'动作进行中，完成后可定位':guideMessage||(demoMode?'演示跟随当前设备；拖动镜头可自由查看':'可主动定位当前设备，再按步骤完成实际操作')}</span>
            </div>}
            <div className="scene-toolbar">
                <div className="scene-title"><span className="live-dot" /><strong>{viewMode === 'firstPerson' ? '柜前操作' : '配电室全景'}</strong><span>教学仿真</span></div>
                <DevicePicker selectedId={panelDevice ?? fpTargetDevice ?? ''} onSelect={cabinet => {
                    handleExitFirstPerson();
                    if (cabinet) handleCabinetClick(cabinet.id, cabinet.type); else {setPanelDevice(null);onDeviceSelect(null);}
                }} />
                {safetyWorkspace?.runtime.enabled && <label className="device-picker">五防教学柜<select aria-label="选择三维五防教学柜" value={safetySelected ? selectedDeviceId ?? '' : ''} onChange={event => handleSafetySelect(event.target.value || null)}>
                    <option value="">独立虚拟教学区</option>{safetyWorkspace.runtime.deviceIds.map(id => <option key={id} value={id}>{safetyWorkspace.definition?.devices.find(device => device.id === id)?.label ?? id}</option>)}</select></label>}
                <div className="scene-view-actions">
                    {viewMode === 'firstPerson' && <><button onClick={handleExitFirstPerson}>退出柜前操作</button><button onClick={() => {
                        const canvas = viewportRef.current?.querySelector('canvas');
                        if (!canvas) return;
                        setLookError('');
                        try { const request = canvas.requestPointerLock(); request?.catch(() => setLookError('环顾未能启用，可继续使用部件特写操作。')); }
                        catch { setLookError('环顾未能启用，可继续使用部件特写操作。'); }
                    }}>开启鼠标环顾</button>{lookError && <span role="status">{lookError}</span>}<select aria-label="部件特写" value={focusPart} onChange={e => {setFocusOverride(null);setFollowing(false);setFocusPart(e.target.value as CabinetFocus);}}><option value="whole">柜体全貌</option><option value="body">本体与抽架</option><option value="key">钥匙特写</option><option value="rack">摇柄特写</option><option value="spring">储能手柄特写</option><option value="reset">Reset特写</option><option value="lock">锁牌特写</option><option value="meter">仪表特写</option><option value="contacts">位置触点特写</option><option value="ready">就绪指示特写</option><option value="trip">脱扣/复位特写</option></select></>}
                    <select aria-label="分区视图" value={zone} onChange={event => {
                        setFollowing(false);setZone(event.target.value as keyof typeof QUADRANTS | '');
                        setFocusView(false); handleExitFirstPerson(); setCameraRevision(n => n + 1);
                    }}><option value="">全景</option>{Object.keys(QUADRANTS).map(key => <option key={key} value={key}>{key} 分区</option>)}</select>
                    <button onClick={() => { setFollowing(false);handleExitFirstPerson(); setZone(''); setFocusView(false); setCameraRevision(n => n + 1); }}>全景复位</button>
                    <button disabled={!focusDevice} onClick={() => { handleExitFirstPerson(); setZone(''); setFocusView(true); setCameraRevision(n => n + 1); }}>定位设备</button>
                    <button aria-pressed={showLabels} onClick={() => setShowLabels(value => !value)}>详细标签</button>
                    <button aria-pressed={showSingleLine} onClick={() => setShowSingleLine(value => !value)}>单线图</button>
                    <details className="scene-legend">
                        <summary>图例</summary>
                        <div className="scene-legend-body">
                            <span><i style={{ background: '#22c55e' }} />合闸 I（本体指示条绿色）</span>
                            <span><i style={{ background: '#ef4444' }} />分闸 O（本体指示条红色）</span>
                            <span><i style={{ background: '#dc2626', borderRadius: 2 }} />挂牌：红色“禁止”牌 + ⚠ 文字</span>
                            <span><i style={{ background: '#f59e0b', border: '1px solid #fbbf24' }} />当前步骤 / 选中：琥珀描边 + 柜号高亮</span>
                            <span><i style={{ background: '#60a5fa' }} />母线有压；灰色为失压（另有文字“失电”）</span>
                            <span>变压器上方：<i style={{ background: '#60a5fa' }} />市电 I、<i style={{ background: '#fb923c' }} />市电 II、<i style={{ background: '#fbbf24' }} />换电；红色闪烁=失电。联络线：<i style={{ background: '#06b6d4' }} />青色=有电，暗青=失电</span>
                            <em>颜色之外同时用字母（I/O）、符号（⚠）和文字区分，不只靠红绿。</em>
                        </div>
                    </details>
                </div>
            </div>
            <div className="scene-workspace">
            {showSingleLine && (
                <SingleLine2D
                    edges={edgeViews}
                    nodes={nodes}
                    breakers={breakers}
                    switches={switches}
                    ats={ats}
                    selectedDeviceId={selectedDeviceId}
                    onSelectDevice={(id) => {
                        const cab = getAllCabinets().find(c => c.id === id);
                        if (cab) handleCabinetClick(cab.id, cab.type);
                    }}
                    onClose={() => setShowSingleLine(false)}
                />
            )}
            <div ref={viewportRef} data-graphics-tier={graphics.tier} className={`scene-viewport ${viewMode === 'firstPerson' ? 'first-person' : ''} ${showLabels ? 'labels-expanded' : 'labels-compact'}`}>
            {demoMode && guidanceAllowed && <div className={`demo-sync-hud ${syncPhase}`} data-demo-sync-hud data-demo-focus={demoFocus.kind} data-demo-action={currentStepAction??''} data-demo-instruction={guideInstructionId??''} data-demo-speed={demoSpeed} data-demo-workspace={workspaceKind} data-guide-x={guideDeviceInfo?.position[0] ?? ''} data-guide-z={guideDeviceInfo?.position[2] ?? ''} data-demo-phase={syncPhase} aria-live="polite">
                <span className="demo-sync-dot" aria-hidden="true" />
                <div className="demo-sync-copy">
                    <strong>{syncPhase==='hold'?'保持动作画面':syncPhase==='syncing'?'镜头切换中':syncPhase==='paused'?'跟随已暂停':syncPhase==='idle'?'等待步骤':'画面已同步'}</strong>
                    <span>{demoSpeed==='fast'?'快速演示 · 全景跟随':workspaceKind==='virtual'?`${actionNumber?`动作 ${actionNumber}/${actionTotal} · `:''}虚拟教学支路 · ${guideDevice??virtualDeviceId??'工作台'}`:workspaceKind==='check'?`${actionNumber?`动作 ${actionNumber}/${actionTotal} · `:''}独立检查工作区 · 左侧作业检查与确认`:workspaceKind==='service'?`${actionNumber?`动作 ${actionNumber}/${actionTotal} · `:''}物业服务 · 监测页`: `${actionNumber?`动作 ${actionNumber}/${actionTotal} · `:''}${currentStepTitle?`${currentStepTitle} · `:guideDevice?`${guideDevice} · `:''}特写：${demoFocus.label}`}</span>
                </div>
            </div>}
            <div className="scene-observation-rail">
                <SupplyObservationsDock observations={observedSupply} focusController={supplyFocusController} selectedDeviceId={viewMode==='orbit'?selectedDeviceId:null} sessionKey={observationSession} onSelect={id=>{handleExitFirstPerson();handleCabinetClick(id,'main');}} onClear={()=>{handleExitFirstPerson();onDeviceSelect(null);setPanelDevice(null);}}/>
                <div ref={setSafetyPanelTarget} className="scene-selected-safety-panel" data-selected-device={safetySelected?selectedDeviceId:undefined}/>
            </div>
            <SafetyScenePanelTarget.Provider value={safetyPanelReady?safetyPanelTarget:null}>
            <Canvas
                frameloop={getSimBridge().isPaused() ? 'demand' : 'always'}
                key={cameraRevision}
                events={store => {
                    const manager = pointerEvents(store);
                    return { ...manager, compute: (event, state, previous) => {
                        if (document.pointerLockElement === state.gl.domElement) {
                            state.pointer.set(0, 0);
                            state.raycaster.setFromCamera(state.pointer, state.camera);
                        } else manager.compute?.(event, state, previous);
                    } };
                }}
                shadows={graphics.shadows}
                gl={{ antialias: graphics.antialias, powerPreference: 'high-performance' }}
                dpr={graphics.tier === 'software' ? 0.5 : [1, 2]}
                camera={{ position: [0, 25, 32], fov: 40 }}
                style={{ position: 'absolute', inset: 0, background: 'linear-gradient(180deg, #1e293b 0%, #0f172a 100%)' }}
            >
                <SceneRendererLifetime />
                <Suspense fallback={null}>
                    {/* 视角控制 */}
                    {viewMode === 'orbit' ? (
                        <DemoCameraController
                            targetPosition={demoOrbitCloseup ? demoFocusWorld : focusView ? focusPosition?.position ?? null : zone ? [QUADRANTS[zone].cx, 0, QUADRANTS[zone].cz] : null}
                            rotationY={demoOrbitCloseup ? guideDeviceInfo?.rotationY ?? 0 : focusView ? focusPosition?.rotationY ?? 0 : zone === 'T2' || zone === 'T3' ? Math.PI : 0}
                            demoMode={true}
                            requestSequence={cameraRequest}
                            onUserNavigation={pauseFollowing}
                            zoomIn={focusView}
                            focusPoint={demoOrbitCloseup ? demoFocusWorld : null}
                            focusDistance={demoFocus.distance}
                            focusSide={demoFocus.side}
                            focusKey={`${guideInstructionId ?? ''}/${currentStepAction ?? ''}`}
                        />
                    ) : fpDeviceInfo && (
                        <FirstPersonController
                            enabled={viewMode === 'firstPerson'}
                            focusPart={focusPart}
                            focusOverride={focusOverride}
                            targetPosition={fpDeviceInfo.position}
                            targetRotationY={fpDeviceInfo.rotationY}
                            onExit={handleExitFirstPerson}
                            onTogglePanel={handleTogglePanel}
                        />
                    )}

                    {selectedDeviceId && !safetySelected && focusPosition && observationBridge.isDiagnosticEnabled() && <DiagnosticPoints3D key={`${observationSession}/${selectedDeviceId}`} deviceId={selectedDeviceId} position={[focusPosition.position[0],focusPosition.position[1]+2.7,focusPosition.position[2]]}/> }
                    <Lighting shadows={graphics.shadows} simple={graphics.tier==='software'} />
                    <Floor simple={graphics.tier==='software'} />

                    {demoMode && <DemoStepMarkers3D instructions={currentStepInstructions} activeId={guideInstructionId} positionOf={id => safetyPositions.get(id) ?? getDevicePosition(id)} />}

                    {workspaceKind === 'device' && currentPos && viewMode === 'orbit' && <GuideArrow targetPosition={currentPos.position} showLabel={selectedDeviceId !== currentStepDevice} text={`请操作 ${currentStepDevice}`} />}

                    {safetyWorkspace?.runtime.enabled && safetyWorkspace.definition && safetyWorkspace.runtime.deviceIds.map(id => <VirtualHVCabinet key={id}
                        definition={safetyWorkspace.definition} safety={safetyWorkspace.runtime.state} deviceId={id}
                        position={safetyPositions.get(id)?.position} selected={selectedDeviceId === id} onSelect={handleSafetySelect}
                        actions={selectedDeviceId === id ? safetyWorkspace.actions : []} busy={selectedDeviceId === id && safetyWorkspace.busy}
                        readOnly={safetyWorkspace.paused || !onSafetyAction} onAction={action => onSafetyAction?.(action)} />)}

                    {/* 四象限渲染 - 面板朝内布局 */}
                    <QuadrantRenderer
                        quadrant={QUADRANTS.T1}
                        supplyObservationDocked supplyFocusController={supplyFocusController} supplyObservationScope={observationSession}
                        supplyObservation={observedSupply.find(item=>item.id==='T1')}
                        onSupplyObserve={()=>handleCabinetClick('1AA0','main')}
                        onSupplyDismiss={()=>{onDeviceSelect(null);setPanelDevice(null);}}
                        cabinets={T1_CABINETS}
                        breakers={breakers}
                        switches={switches}
                        ats={ats}
                        nodes={nodes}
                        selectedDeviceId={selectedDeviceId}
                        currentStepDevice={guideDevice || null}
                        teachingVisual={teachingVisual}
                        onDeviceSelect={onDeviceSelect}
                        onCabinetClick={handleCabinetClick}
                        onAction={onAction}
                        hiddenCabinetId={viewMode === 'firstPerson' ? fpTargetDevice : null}
                    />
                    <QuadrantRenderer
                        quadrant={QUADRANTS.T2}
                        supplyObservationDocked supplyFocusController={supplyFocusController} supplyObservationScope={observationSession}
                        supplyObservation={observedSupply.find(item=>item.id==='T2')}
                        onSupplyObserve={()=>handleCabinetClick('2AA0','main')}
                        onSupplyDismiss={()=>{onDeviceSelect(null);setPanelDevice(null);}}
                        cabinets={T2_CABINETS}
                        breakers={breakers}
                        switches={switches}
                        ats={ats}
                        nodes={nodes}
                        selectedDeviceId={selectedDeviceId}
                        currentStepDevice={guideDevice || null}
                        teachingVisual={teachingVisual}
                        onDeviceSelect={onDeviceSelect}
                        onCabinetClick={handleCabinetClick}
                        onAction={onAction}
                        rotationY={Math.PI}
                        hiddenCabinetId={viewMode === 'firstPerson' ? fpTargetDevice : null}
                    />
                    <QuadrantRenderer
                        quadrant={QUADRANTS.T3}
                        supplyObservationDocked supplyFocusController={supplyFocusController} supplyObservationScope={observationSession}
                        supplyObservation={observedSupply.find(item=>item.id==='T3')}
                        onSupplyObserve={()=>handleCabinetClick('3AA0','main')}
                        onSupplyDismiss={()=>{onDeviceSelect(null);setPanelDevice(null);}}
                        cabinets={T3_CABINETS}
                        breakers={breakers}
                        switches={switches}
                        ats={ats}
                        nodes={nodes}
                        selectedDeviceId={selectedDeviceId}
                        currentStepDevice={guideDevice || null}
                        teachingVisual={teachingVisual}
                        onDeviceSelect={onDeviceSelect}
                        onCabinetClick={handleCabinetClick}
                        onAction={onAction}
                        rotationY={Math.PI}
                        hiddenCabinetId={viewMode === 'firstPerson' ? fpTargetDevice : null}
                    />
                    <QuadrantRenderer
                        quadrant={QUADRANTS.T4}
                        supplyObservationDocked supplyFocusController={supplyFocusController} supplyObservationScope={observationSession}
                        supplyObservation={observedSupply.find(item=>item.id==='T4')}
                        onSupplyObserve={()=>handleCabinetClick('4AA0','main')}
                        onSupplyDismiss={()=>{onDeviceSelect(null);setPanelDevice(null);}}
                        cabinets={T4_CABINETS}
                        breakers={breakers}
                        switches={switches}
                        ats={ats}
                        nodes={nodes}
                        selectedDeviceId={selectedDeviceId}
                        currentStepDevice={guideDevice || null}
                        teachingVisual={teachingVisual}
                        onDeviceSelect={onDeviceSelect}
                        onCabinetClick={handleCabinetClick}
                        onAction={onAction}
                        hiddenCabinetId={viewMode === 'firstPerson' ? fpTargetDevice : null}
                    />

                    {/* T1-T2 联络线 - 1AA5 在 T1 的 dx=0.5，2AA5 在 T2 的 dx=0.5 */}
                    <TieLine3D
                        startPos={getDevicePosition('1AA5')!.position}
                        endPos={getDevicePosition('2AA5')!.position}
                        label="T1-T2 联络"
                        edges={[edgeViews.get('E_T12_1'), edgeViews.get('E_T12_2')]}
                        color="#06b6d4"
                    />

                    {/* T3-T4 联络线 - 3AA6 在 T3 的 dx=0，4AA6 在 T4 的 dx=1 */}
                    <TieLine3D
                        startPos={getDevicePosition('3AA6')!.position}
                        endPos={getDevicePosition('4AA6')!.position}
                        label="T3-T4 联络"
                        edges={[edgeViews.get('E_T34_3'), edgeViews.get('E_T34_4')]}
                        color="#06b6d4"
                    />

                    <TransformerSupplyLabels3D nodes={nodes} />

                    {/* 第一人称模式下渲染柜体内部 */}
                    {viewMode === 'firstPerson' && fpDeviceInfo && (
                        <CabinetInterior3D
                            key={fpDeviceInfo.deviceId}
                            deviceId={fpDeviceInfo.deviceId}
                            state={fpDeviceInfo.state}
                            label={fpDeviceInfo.label}
                            position={fpDeviceInfo.position}
                            rotationY={fpDeviceInfo.rotationY}
                            consoleTarget={consoleRef}
                            onAction={onAction}
                        />
                    )}

                </Suspense>
            </Canvas>
            </SafetyScenePanelTarget.Provider>

            {/* 第一人称模式 UI 提示 */}


            <FirstPersonCrosshair visible={viewMode === 'firstPerson'} />

            <div className="scene-caption">{viewMode === 'firstPerson' ? '柜前操作：按步骤操作摇柄 · 每档核对位置 · 环顾需主动开启' : '左键旋转 · 右键平移 · 滚轮缩放 · 点击柜体操作'}</div>
            </div>
            {workspaceKind === 'virtual' && virtualDeviceId && !panelDevice ? <VirtualTeachingCard deviceId={virtualDeviceId} onOpenMonitor={onOpenMonitor} /> : <DeviceWorkspace deviceId={safetySelected ? null : viewMode === 'firstPerson' ? fpTargetDevice : panelDevice}
                firstPerson={viewMode === 'firstPerson'} consoleTarget={consoleRef} breakers={breakers} switches={switches} ats={ats}
                actionNumber={actionNumber} actionTotal={actionTotal}
                onAction={onAction} onClose={() => setPanelDevice(null)} onEnterFirstPerson={handleEnterFirstPerson}
                highlightAction={guidanceAllowed&&panelDevice===guideDevice&&(demoMode||guidedDevice===panelDevice) ? currentStepAction || undefined : undefined}
                guideSequence={cameraRequest} guideInstructionId={guideInstructionId}
                guideActive={guidanceAllowed&&guidedDevice===panelDevice} />}

            </div>
        </div>
    );
}
