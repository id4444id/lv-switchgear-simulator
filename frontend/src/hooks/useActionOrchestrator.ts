/**
 * useActionOrchestrator - 统一动作编排 Hook
 * 
 * 核心职责:
 * 1. PreCheck - 使用 ActionValidator 验证
 * 2. AnimateStart - 播放机械反馈动画
 * 3. Commit - 在动画时序点 dispatch action
 * 4. AnimateEnd/Fail - 补全动画或播放失败反馈
 */

import { useState, useRef, useCallback, useMemo } from 'react';
import type { ActionType, Action, ActionResult } from '../types';
import { getActionSequence, playGenericFailure, type ActionRefs } from '../animation/ActionRegistry';
import { delay, playSound, SOUNDS } from '../animation/animationPrimitives';

// ============ 类型定义 ============

export interface ActionValidation {
    allowed: boolean;
    ruleId?: string;
    message?: string;
}

export interface UseActionOrchestratorOptions {
    /** 设备 ID */
    deviceId: string;

    /**
     * Action 派发回调 - 必须返回执行结果
     * 返回 Promise<ActionResult> 以便 orchestrator 等待真实执行结果
     */
    onAction: (action: Action) => Promise<ActionResult> | ActionResult;

    /** 获取指定 action 的验证结果 */
    getValidation: (actionType: ActionType) => ActionValidation;

    /** 可选: Action 完成后的回调 */
    onActionComplete?: (result: ActionResult) => void;
}

export interface UseActionOrchestratorReturn {
    /**
     * 执行动作 - 核心方法
     * 自动处理: PreCheck → AnimateStart → Commit → AnimateEnd/Fail
     */
    runAction: (actionType: ActionType, payload?: Record<string, unknown>) => Promise<ActionResult>;

    /** 当前是否正在执行动作 (忙碌锁) */
    isBusy: boolean;

    /** 当前正在执行的动作类型 */
    currentAction: ActionType | null;

    /** 上一次动作的结果 */
    lastResult: ActionResult | null;

    /**
     * 动画 Refs - 需要由 3D 组件填充
     * 组件应在 useEffect 中将 mesh refs 赋值到此对象
     */
    refs: React.MutableRefObject<ActionRefs>;

    /**
     * 手动触发失败动画
     * 用于外部规则阻断时的视觉反馈
     */
    triggerFailure: (message?: string) => Promise<void>;
}

// ============ Hook 实现 ============

export function useActionOrchestrator(options: UseActionOrchestratorOptions): UseActionOrchestratorReturn {
    const { deviceId, onAction, getValidation, onActionComplete } = options;

    // 状态
    const [isBusy, setIsBusy] = useState(false);
    const [currentAction, setCurrentAction] = useState<ActionType | null>(null);
    const [lastResult, setLastResult] = useState<ActionResult | null>(null);

    // Refs - 用于存储 3D mesh 引用
    const refsHolder = useRef<ActionRefs>({});

    // 回调引用 (避免闭包问题)
    const onActionRef = useRef(onAction);
    onActionRef.current = onAction;
    const onCompleteRef = useRef(onActionComplete);
    onCompleteRef.current = onActionComplete;
    const getValidationRef = useRef(getValidation);
    getValidationRef.current = getValidation;

    /**
     * 触发失败动画
     */
    const triggerFailure = useCallback(async (message?: string) => {
        const sequence = currentAction ? getActionSequence(currentAction) : null;
        if (sequence?.animateFail) {
            await sequence.animateFail(refsHolder.current, message);
        } else {
            await playGenericFailure(refsHolder.current);
        }
    }, [currentAction]);

    /**
     * 核心: 执行动作
     */
    const runAction = useCallback(async (
        actionType: ActionType,
        payload?: Record<string, unknown>
    ): Promise<ActionResult> => {
        // 1. 检查忙碌锁
        if (isBusy) {
            const result: ActionResult = {
                success: false,
                message: '设备正在操作中，请稍候',
            };
            return result;
        }

        // 2. PreCheck - 验证
        const validation = getValidationRef.current(actionType);
        if (!validation.allowed) {
            // 播放失败动画
            const sequence = getActionSequence(actionType);
            if (sequence?.animateFail) {
                await sequence.animateFail(refsHolder.current, validation.message);
            } else {
                await playGenericFailure(refsHolder.current);
            }

            const result: ActionResult = {
                success: false,
                blocked: true,
                message: validation.message,
                ruleId: validation.ruleId,
            };
            setLastResult(result);
            return result;
        }

        // 3. 设置忙碌状态
        setIsBusy(true);
        setCurrentAction(actionType);

        try {
            // 获取动画序列
            const sequence = getActionSequence(actionType);

            let dispatchResult: ActionResult;

            if (sequence) {
                // 4. AnimateStart - 立即给用户机械反馈
                await sequence.animateStart(refsHolder.current);

                // 5. Commit - 在真实触点变化时刻 dispatch
                await delay(sequence.commitDelayMs);

                // === 核心修复：等待真实执行结果 ===
                const rawResult = onActionRef.current({ type: actionType, deviceId, payload });
                dispatchResult = rawResult instanceof Promise ? await rawResult : rawResult;

                // 6. AnimateEnd - 根据真实执行结果决定动画
                if (dispatchResult.success) {
                    await sequence.animateEnd(refsHolder.current, true);
                } else {
                    // 执行失败 - 播放失败动画
                    if (sequence.animateFail) {
                        await sequence.animateFail(refsHolder.current, dispatchResult.message);
                    } else {
                        await playGenericFailure(refsHolder.current);
                    }
                    playSound(SOUNDS.FAILURE_BUZZ, 0.4);
                }
            } else {
                // 没有注册动画序列，直接 dispatch
                const rawResult = onActionRef.current({ type: actionType, deviceId, payload });
                dispatchResult = rawResult instanceof Promise ? await rawResult : rawResult;
            }

            // 返回真实执行结果
            setLastResult(dispatchResult);
            onCompleteRef.current?.(dispatchResult);
            return dispatchResult;

        } catch (error) {
            // 异常处理
            console.error('[ActionOrchestrator] Error:', error);
            await playGenericFailure(refsHolder.current);
            playSound(SOUNDS.FAILURE_BUZZ, 0.4);

            const result: ActionResult = {
                success: false,
                message: error instanceof Error ? error.message : '操作失败',
            };
            setLastResult(result);
            return result;

        } finally {
            // 7. 释放忙碌锁
            setIsBusy(false);
            setCurrentAction(null);
        }
    }, [isBusy, deviceId]);

    // 返回值 memoize
    return useMemo(() => ({
        runAction,
        isBusy,
        currentAction,
        lastResult,
        refs: refsHolder,
        triggerFailure,
    }), [runAction, isBusy, currentAction, lastResult, triggerFailure]);
}

export default useActionOrchestrator;
