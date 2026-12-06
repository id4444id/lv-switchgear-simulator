import { useState, useRef, useCallback, useMemo, useEffect, useSyncExternalStore } from 'react';
import type { ActionType, Action, ActionResult } from '../types';
import { getActionSequence, playGenericFailure, captureActionPose, type ActionRefs } from '../animation/ActionRegistry';
import { deviceOperations, executeDeviceOperation } from '../animation/deviceOperation';
import { getSimBridge } from '../bridge';
import { delay } from '../animation/animationPrimitives';

export interface ActionValidation { allowed: boolean; ruleId?: string; message?: string }
export interface UseActionOrchestratorOptions {
    deviceId: string;
    onAction: (action: Action) => Promise<ActionResult> | ActionResult;
    getValidation: (actionType: ActionType) => ActionValidation;
    onActionComplete?: (result: ActionResult) => void;
}
export function useActionOrchestrator(options: UseActionOrchestratorOptions) {
    const { deviceId } = options;
    const current = useRef(options); current.current = options;
    const owner = useRef(Symbol('action-orchestrator'));
    const mounted = useRef(false);
    const operationEpoch = useRef(0);
    const refsHolder = useRef<ActionRefs>({});
    const [lastOutcome, setLastOutcome] = useState<{ deviceId: string; epoch: number; result: ActionResult } | null>(null);
    const process = useSyncExternalStore(deviceOperations.subscribe, () => deviceOperations.getSnapshot(deviceId));
    useEffect(() => {
        mounted.current = true;
        const operationOwner = owner.current;
        const interrupt = () => deviceOperations.cancelOwner(operationOwner);
        window.addEventListener('blur', interrupt);
        const bridge = getSimBridge();
        const unsubscribe = bridge.subscribe(() => {
            if (bridge.isPaused() || bridge.getOperationEpoch() !== operationEpoch.current) interrupt();
        });
        const visibility = () => { if (document.hidden) interrupt(); };
        document.addEventListener('visibilitychange', visibility);
        return () => {
            mounted.current = false; interrupt(); unsubscribe();
            window.removeEventListener('blur', interrupt);
            document.removeEventListener('visibilitychange', visibility);
        };
    }, [deviceId]);
    const runAction = useCallback(async (actionType: ActionType, payload?: Record<string, unknown>): Promise<ActionResult> => {
        const bridge = getSimBridge(), epoch = bridge.getOperationEpoch();
        operationEpoch.current = epoch;
        const refs = refsHolder.current;
        const restore = captureActionPose(refs);
        let operationId = 0;
        const sequence = getActionSequence(actionType);
        const isCurrent = () => mounted.current && current.current.deviceId === deviceId && bridge.getOperationEpoch() === epoch && !bridge.isPaused();
        const result = await executeDeviceOperation({ deviceId, action: actionType, owner: owner.current, isCurrent,
            onBegin: token => { operationId = token.id; },
            validate: () => {
                const precheck = current.current.getValidation(actionType);
                return precheck.allowed ? bridge.checkActionAllowed({ type: actionType, deviceId, payload }) : precheck;
            },
            interact: async token => {
                operationId = token.id;
                refs.signal = token.signal;
                if (sequence) await Promise.all([sequence.animateStart(refs), delay(sequence.commitDelayMs, token.signal)]);
            },
            command: () => current.current.onAction({ type: actionType, deviceId, payload }),
            settle: async result => {
                if (sequence) {
                    if (result.success) await sequence.animateEnd(refs, true);
                    else await (sequence.animateFail?.(refs, result.message) ?? playGenericFailure(refs));
                }
            },
            cancelVisual: restore,
            interruptVisual: () => {
                refs.offButton?.scale.setScalar(1); refs.onButton?.scale.setScalar(1); refs.outputIndicator?.scale.setScalar(1);
            },
        });
        // 按钮回弹是视觉收尾；不回退drawer、钥匙归属或已提交的设备状态。
        if (operationId && deviceOperations.getSnapshot(deviceId).id === operationId) {
            refs.offButton?.scale.setScalar(1); refs.onButton?.scale.setScalar(1); refs.outputIndicator?.scale.setScalar(1);
        }
        if (mounted.current && current.current.deviceId === deviceId && bridge.getOperationEpoch() === epoch && operationId && deviceOperations.getSnapshot(deviceId).id === operationId) {
            setLastOutcome({ deviceId, epoch, result }); current.current.onActionComplete?.(result);
        }
        return result;
    }, [deviceId]);
    const triggerFailure = useCallback(async () => { await playGenericFailure(refsHolder.current); }, []);
    const lastResult = lastOutcome?.deviceId === deviceId && lastOutcome.epoch === getSimBridge().getOperationEpoch() ? lastOutcome.result : null;
    const phaseLabels = { PRECHECK: '核对条件', INTERACTING: '操作进行中', COMMITTING: '正在提交', COMPLETED: '已完成', REJECTED: '已拒绝', CANCELLED: '已取消' };
    const phaseLabel = process.busy ? phaseLabels[process.phase] : (lastResult?.noChange || lastResult?.status === 'DUPLICATE' || lastResult?.status === 'NO_CHANGE') ? '状态未变化' : lastResult ? phaseLabels[process.phase] : '待操作';
    return useMemo(() => ({ runAction, isBusy: process.busy,
        currentAction: process.busy ? process.action as ActionType : null, phase: process.phase, phaseLabel,
        committed: process.committed, lastResult, refs: refsHolder, triggerFailure,
    }), [runAction, process, phaseLabel, lastResult, triggerFailure]);
}
export type UseActionOrchestratorReturn = ReturnType<typeof useActionOrchestrator>;
export default useActionOrchestrator;
