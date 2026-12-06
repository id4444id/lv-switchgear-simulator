/**
 * 断路器控制按钮 3D 组件 (Orchestrator 版本)
 * 基于 Masterpact MT32 H1 真实设计
 * 使用 ActionOrchestrator 统一管理动画与状态提交
 */

import { resolveCabinetMotion } from '../../config/cabinetMotion';
import { useRef, useEffect, useCallback } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { MasterpactFace3D } from './MasterpactFace3D';
import * as THREE from 'three';
import type { BreakerState, Action, ActionType, ActionResult } from '../../types';
import { useActionOrchestrator, type ActionValidation } from '../../hooks';
import { useBreakerValidator } from '../../hooks/useActionValidator';
import { getSimBridge } from '../../bridge/SimBridge';
import { buildDeviceView } from '../../config/deviceView';
import { canOwnPointer } from '../../hooks/cabinetGesture';

interface BreakerControls3DProps {
    bodyDepth?: React.RefObject<number>;
    readyToClose?: boolean;
    manualCharge?: { pulled: boolean; progress: number; onPull: (amount?: number) => void; onReturn: () => void; onCancel: () => void };
    state: BreakerState;
    deviceId: string;
    /** 
     * Action 派发回调 - 页面唯一命令入口（TrainingPage.dispatch 提交一次并返回结果）。
     * 未提供时回退到 SimBridge.dispatch。组件内部不再叠加第二次派发。
     */
    onAction?: (action: Action) => ActionResult | void;
}

export function BreakerControls3DOrchestrated({ state, deviceId, onAction, manualCharge, readyToClose, bodyDepth }: BreakerControls3DProps) {
    const motion = resolveCabinetMotion(getSimBridge().getDeviceProfile(deviceId));
    // 3D mesh refs
    const offButtonRef = useRef<THREE.Mesh>(null);
    const onButtonRef = useRef<THREE.Mesh>(null);
    const chargeHandleRef = useRef<THREE.Mesh>(null);
    const statusIndicatorRef = useRef<THREE.Mesh>(null);
    const rootRef = useRef<THREE.Group>(null);

    // 使用规则验证器
    const validation = useBreakerValidator(deviceId, state);

    // 获取验证结果的回调
    const getValidation = useCallback((actionType: ActionType): ActionValidation => {
        switch (actionType) {
            case 'OPEN': return validation.canOpen;
            case 'CLOSE': return validation.canClose;
            case 'CHARGE': return { allowed: state.spring_energy === 'DISCHARGED' };
            default: return { allowed: true };
        }
    }, [validation, state.spring_energy]);

    /**
     * 真正的 dispatch 函数 - 只走一条命令路径，保证一次操作只提交一次：
     * 有 onAction 时结果由页面（TrainingPage → SimBridge.dispatch）返回；
     * 没有时回退到 SimBridge。绝不再"先 dispatch 再回调"造成双重提交。
     */
    const dispatchAction = useCallback((action: Action): ActionResult => {
        if (onAction) {
            const result = onAction(action);
            return result ?? { success: false, message: '动作已提交，但调用入口未返回确认结果' };
        }
        return getSimBridge().dispatch({
            type: action.type,
            deviceId: action.deviceId || deviceId,
            payload: action.payload,
        }) as ActionResult;
    }, [deviceId, onAction]);

    // 使用 ActionOrchestrator
    const orchestrator = useActionOrchestrator({
        deviceId,
        onAction: dispatchAction,
        getValidation,
    });

    // 将 mesh refs 同步到 orchestrator（r3f refs 对象为可变容器，行级豁免）
    useEffect(() => {
        // eslint-disable-next-line react-hooks/immutability
        orchestrator.refs.current = {
            offButton: offButtonRef.current,
            onButton: onButtonRef.current,
            chargeHandle: chargeHandleRef.current,
            statusIndicator: statusIndicatorRef.current,
            root: rootRef.current,
        };
    });

    const manualChargeRef = useRef(manualCharge);
    manualChargeRef.current = manualCharge;
    const chargeDrag = useRef<{ id: number; distance: number; lastY: number } | null>(null);
    const isCharged = buildDeviceView({ kind: 'ACB_DRAWOUT', state }).charged;
    // 自动示范没有手工储能手势：储能完成时给手柄一次下压/回程的可见行程，不写内核状态。
    const demoChargePulse = useRef(0);
    const lastSpring = useRef(state.spring_energy);
    useEffect(() => {
        if (getSimBridge().getMode() === 'demo' && lastSpring.current !== state.spring_energy && state.spring_energy === 'CHARGED') demoChargePulse.current = 1;
        lastSpring.current = state.spring_energy;
    }, [state.spring_energy]);

    // 储能动画 (保留原有 useFrame 逻辑)
    useFrame((_, delta) => {
        if (getSimBridge().isPaused()) return;
        if (demoChargePulse.current > 0 && chargeHandleRef.current) {
            demoChargePulse.current = Math.max(0, demoChargePulse.current - delta * 1.4);
            const t = 1 - demoChargePulse.current;
            chargeHandleRef.current.rotation.x = Math.sin(t * Math.PI) * motion.chargeAngleRadians;
            if (demoChargePulse.current === 0) chargeHandleRef.current.rotation.x = 0;
        } else if (manualCharge && chargeHandleRef.current) {
            chargeHandleRef.current.rotation.x += ((manualCharge.pulled ? motion.chargeAngleRadians * manualCharge.progress : 0) - chargeHandleRef.current.rotation.x) * Math.min(1, delta * 12);
        }

    });

    // 分闸操作 - 使用 orchestrator
    const handleOpen = useCallback(() => {
        if (orchestrator.isBusy) return;
        orchestrator.runAction('OPEN');
    }, [orchestrator]);

    // 合闸操作 - 使用 orchestrator
    const handleClose = useCallback(() => {
        if (orchestrator.isBusy) return;
        orchestrator.runAction('CLOSE');
    }, [orchestrator]);

    // 快捷路径也走共享过程，不能在useFrame完成时绕过忙碌/取消直接提交。
    const handleCharge = useCallback(() => {
        if (manualCharge) { if (manualCharge.pulled) manualCharge.onReturn(); else manualCharge.onPull(); return; }
        if (!isCharged) void orchestrator.runAction('CHARGE');
    }, [isCharged, manualCharge, orchestrator]);
    useEffect(() => {
        const interrupt = () => { if (chargeDrag.current) { chargeDrag.current = null; manualChargeRef.current?.onCancel(); } };
        window.addEventListener('blur', interrupt);
        const bridge = getSimBridge(), epoch = bridge.getOperationEpoch();
        const unsubscribe = bridge.subscribe(() => { if (bridge.isPaused() || bridge.getOperationEpoch() !== epoch) interrupt(); });
        const visibility = () => { if (document.hidden) interrupt(); };
        document.addEventListener('visibilitychange', visibility);
        return () => { interrupt(); unsubscribe(); window.removeEventListener('blur', interrupt); document.removeEventListener('visibilitychange', visibility); };
    }, [deviceId]);

    return <MasterpactFace3D deviceId={deviceId} bodyDepth={bodyDepth} state={state} readyToClose={readyToClose ?? getSimBridge().checkActionAllowed({ type: 'CLOSE', deviceId }).allowed} offRef={offButtonRef} onRef={onButtonRef} chargeRef={chargeHandleRef} statusRef={statusIndicatorRef} rootRef={rootRef}
        onOpen={handleOpen} onClose={handleClose}
        onChargeDown={event => {
            event.stopPropagation(); if (!manualCharge) { handleCharge(); return; }
            if (isCharged || getSimBridge().isPaused() || orchestrator.isBusy || !canOwnPointer(chargeDrag.current?.id ?? null, event.pointerId)) return;
            chargeDrag.current = { id: event.pointerId, distance: 0, lastY: event.nativeEvent.clientY };
            (event.target as unknown as Element).setPointerCapture(event.pointerId); manualCharge.onPull(0);
        }}
        onChargeMove={(event: ThreeEvent<PointerEvent>) => {
            const drag = chargeDrag.current; if (!drag || drag.id !== event.pointerId || !manualCharge || getSimBridge().isPaused()) return;
            const dy = event.nativeEvent.clientY - drag.lastY;
            drag.lastY = event.nativeEvent.clientY;
            drag.distance = Math.max(0, drag.distance + dy);
            manualCharge.onPull(Math.min(1, drag.distance / motion.chargeDragPixels));
        }}
        onChargeUp={event => {
            event.stopPropagation(); if (!chargeDrag.current || chargeDrag.current.id !== event.pointerId) return;
            chargeDrag.current = null; manualCharge?.onReturn();
            try { (event.target as unknown as Element).releasePointerCapture(event.pointerId); } catch { /* 浏览器已释放 */ }
        }}
        onChargeCancel={event => { if (chargeDrag.current?.id !== event.pointerId) return; chargeDrag.current = null; manualCharge?.onCancel(); }}
        onReset={() => { void orchestrator.runAction('RESET_TRIP'); }}
        onProtectionReset={() => { void orchestrator.runAction('RESET_PROTECTION'); }} />;
}

export default BreakerControls3DOrchestrated;
