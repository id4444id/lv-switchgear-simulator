/**
 * 摇柄倒闸动画状态机 Hook
 * 基于施耐德 Masterpact MT32 抽出式断路器真实机构设计
 * 
 * 状态流程:
 * IDLE → INSERTING → PULLING → ENGAGED → RELEASED → ROTATING → POSITION_STOP
 */

import { useState, useCallback, useRef } from 'react';
import type { BreakerPosition } from '../types';

// 摇柄操作阶段
export type RackingPhase =
    | 'IDLE'           // 初始状态，摇柄未插入
    | 'INSERTING'      // 摇柄插入中
    | 'INSERTED'       // 摇柄已插入
    | 'PULLING'        // 拉出摇柄中
    | 'ENGAGED'        // 已啮合，等待按下 position release
    | 'RELEASED'       // release 已按下，可旋转
    | 'ROTATING'       // 旋转中
    | 'POSITION_STOP'; // 到达位置，release 弹出

// 摇柄完整状态
export interface RackingState {
    phase: RackingPhase;
    handleInserted: boolean;
    pullMm: number;              // 拉出距离 (mm)，需要 >= 6mm 才啮合
    releasePressed: boolean;     // position release 按钮是否按下
    releasePopOut: boolean;      // position release 是否弹出 (到位时)
    rotationDeg: number;         // 累积旋转角度
    rotationDirection: 'CW' | 'CCW' | null;  // 当前旋转方向
    currentPosition: BreakerPosition;
    targetPosition: BreakerPosition | null;
}

// 位置转换所需角度 (度)
const DEGREES_PER_STAGE = 180; // 每段位置转换约180度
const PULL_ENGAGE_THRESHOLD = 6; // 6mm 啮合阈值

// 位置顺序
const POSITION_ORDER: BreakerPosition[] = ['CONNECTED', 'TEST', 'DISCONNECTED'];

export interface UseRackingAnimationReturn {
    state: RackingState;
    // 操作方法
    insertHandle: () => void;
    removeHandle: () => void;
    pullHandle: (mm: number) => void;
    releaseHandle: () => void;  // 释放拉出
    pressRelease: () => void;   // 按下 position release 按钮
    rotate: (direction: 'CW' | 'CCW', deltaDeg: number) => void;
    reset: () => void;
    // 辅助
    canRotate: boolean;
    canClose: boolean;  // 是否可合闸
    isAtStop: boolean;  // 是否在位置停止点
}

export function useRackingAnimation(
    initialPosition: BreakerPosition,
    onPositionReached: (pos: BreakerPosition) => void,
    onAction?: (action: { type: string; deviceId?: string; payload?: unknown }) => void
): UseRackingAnimationReturn {
    const [state, setState] = useState<RackingState>({
        phase: 'IDLE',
        handleInserted: false,
        pullMm: 0,
        releasePressed: false,
        releasePopOut: true,  // 初始弹出状态
        rotationDeg: 0,
        rotationDirection: null,
        currentPosition: initialPosition,
        targetPosition: null,
    });

    const actionCallbackRef = useRef(onAction);
    actionCallbackRef.current = onAction;

    // 插入摇柄
    const insertHandle = useCallback(() => {
        setState(prev => {
            if (prev.handleInserted) return prev;
            return {
                ...prev,
                phase: 'INSERTED',
                handleInserted: true,
                pullMm: 0,
                releasePressed: false,
                releasePopOut: true,
            };
        });
    }, []);

    // 移除摇柄
    const removeHandle = useCallback(() => {
        setState(prev => ({
            ...prev,
            phase: 'IDLE',
            handleInserted: false,
            pullMm: 0,
            releasePressed: false,
            rotationDeg: 0,
            rotationDirection: null,
        }));
    }, []);

    // 拉出摇柄
    const pullHandle = useCallback((mm: number) => {
        setState(prev => {
            if (!prev.handleInserted) return prev;

            const newPullMm = Math.max(0, Math.min(mm, 10)); // 最大10mm
            const isEngaged = newPullMm >= PULL_ENGAGE_THRESHOLD;

            return {
                ...prev,
                phase: isEngaged ? 'ENGAGED' : 'PULLING',
                pullMm: newPullMm,
            };
        });
    }, []);

    // 释放拉出 (弹回)
    const releaseHandle = useCallback(() => {
        setState(prev => {
            if (prev.phase === 'ROTATING') return prev; // 旋转中不能释放
            return {
                ...prev,
                phase: prev.handleInserted ? 'INSERTED' : 'IDLE',
                pullMm: 0,
            };
        });
    }, []);

    // 按下 position release 按钮
    const pressRelease = useCallback(() => {
        setState(prev => {
            // 必须已啮合且 release 当前是弹出状态
            if (prev.phase !== 'ENGAGED' || !prev.releasePopOut) return prev;

            return {
                ...prev,
                phase: 'RELEASED',
                releasePressed: true,
                releasePopOut: false,
                rotationDeg: 0, // 重置旋转累积
            };
        });
    }, []);

    // 旋转摇柄
    const rotate = useCallback((direction: 'CW' | 'CCW', deltaDeg: number) => {
        setState(prev => {
            // 必须在 RELEASED 状态才能旋转
            if (prev.phase !== 'RELEASED' && prev.phase !== 'ROTATING') return prev;

            const newRotation = prev.rotationDeg + Math.abs(deltaDeg);
            const currentIdx = POSITION_ORDER.indexOf(prev.currentPosition);

            // 计算目标位置
            let targetIdx: number;
            if (direction === 'CCW') {
                // 逆时针 = 摇出
                targetIdx = Math.min(currentIdx + 1, POSITION_ORDER.length - 1);
            } else {
                // 顺时针 = 摇入
                targetIdx = Math.max(currentIdx - 1, 0);
            }

            const targetPosition = POSITION_ORDER[targetIdx];

            // 检查是否到达位置
            if (newRotation >= DEGREES_PER_STAGE && targetIdx !== currentIdx) {
                // 到达新位置！
                const newPosition = targetPosition;

                // 触发回调
                setTimeout(() => {
                    onPositionReached(newPosition);
                }, 0);

                return {
                    ...prev,
                    phase: 'POSITION_STOP',
                    rotationDeg: 0,
                    rotationDirection: null,
                    releasePressed: false,
                    releasePopOut: true, // release 弹出
                    currentPosition: newPosition,
                    targetPosition: null,
                };
            }

            return {
                ...prev,
                phase: 'ROTATING',
                rotationDeg: newRotation,
                rotationDirection: direction,
                targetPosition,
            };
        });
    }, [onPositionReached]);

    // 重置所有状态
    const reset = useCallback(() => {
        setState({
            phase: 'IDLE',
            handleInserted: false,
            pullMm: 0,
            releasePressed: false,
            releasePopOut: true,
            rotationDeg: 0,
            rotationDirection: null,
            currentPosition: initialPosition,
            targetPosition: null,
        });
    }, [initialPosition]);

    // 计算派生状态
    const canRotate = state.phase === 'RELEASED' || state.phase === 'ROTATING';
    const canClose = state.currentPosition === 'CONNECTED' && state.phase === 'IDLE';
    const isAtStop = state.phase === 'POSITION_STOP';

    return {
        state,
        insertHandle,
        removeHandle,
        pullHandle,
        releaseHandle,
        pressRelease,
        rotate,
        reset,
        canRotate,
        canClose,
        isAtStop,
    };
}

export default useRackingAnimation;
