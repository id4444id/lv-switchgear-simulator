/**
 * SwitchFixedRotary - 固定式旋转手柄开关组件
 * 对应设备类型: SWITCH_FIXED_ROTARY
 * 外观: 封闭式面板 + 黑色旋转手柄 (如 2AA5)
 * 
 * 优化: 使用 SimBridge.dispatch 获取执行结果，确保动画与状态同步
 */

import { useState, useCallback } from 'react';
import { motion } from 'framer-motion';
import type { SwitchState, Action, ActionResult } from '../../types';
import { getSimBridge } from '../../bridge/SimBridge';
import './devices.css';

interface SwitchFixedRotaryProps {
    deviceId: string;
    label: string;
    state: SwitchState;
    isSelected: boolean;
    onAction?: (action: Action) => void;  // 可选：兼容旧代码
    onClick: () => void;
}

export function SwitchFixedRotary({
    deviceId,
    label,
    state,
    isSelected,
    onAction,
    onClick,
}: SwitchFixedRotaryProps) {
    const isClosed = state.contact === 'CLOSED';
    const [isAnimating, setIsAnimating] = useState(false);
    const [buttonPressed, setButtonPressed] = useState(false);
    const [lastResult, setLastResult] = useState<ActionResult | null>(null);
    const [shaking, setShaking] = useState(false);

    /**
     * 执行 dispatch 并返回结果
     */
    const dispatchAction = useCallback((action: Action): ActionResult => {
        const bridge = getSimBridge();
        const result = bridge.dispatch({
            type: action.type,
            deviceId: action.deviceId || deviceId,
            payload: action.payload,
        });
        // 兼容旧代码
        onAction?.(action);
        return result;
    }, [deviceId, onAction]);

    /**
     * 旋转手柄操作 - 使用 dispatch 结果决定动画
     */
    const handleToggle = useCallback(async () => {
        if (isAnimating) return; // 忽略连续点击

        setButtonPressed(true);
        setIsAnimating(true);

        // 按钮回弹
        setTimeout(() => setButtonPressed(false), 150);

        // 等待旋转动画进行到 350ms
        await new Promise(resolve => setTimeout(resolve, 350));

        // 执行 dispatch 并获取结果
        const actionType = isClosed ? 'SWITCH_OFF' : 'SWITCH_ON';
        const result = dispatchAction({ type: actionType, deviceId });
        setLastResult(result);

        if (!result.success) {
            // 执行失败 - 播放抖动动画
            setShaking(true);
            setTimeout(() => setShaking(false), 400);
        }

        setIsAnimating(false);
    }, [isClosed, deviceId, dispatchAction, isAnimating]);

    return (
        <motion.div
            className={`device-card switch-fixed-rotary ${isSelected ? 'selected' : ''}`}
            onClick={onClick}
            whileHover={{ scale: 1.02 }}
            transition={{ duration: 0.15 }}
        >
            {/* 设备标题 */}
            <div className="device-header">
                <span className="device-id">{deviceId}</span>
                <span className="device-label">{label}</span>
            </div>

            {/* 旋转手柄显示 */}
            <div className="rotary-handle-container">
                <motion.div
                    className={`rotary-handle ${isClosed ? 'on' : 'off'}`}
                    animate={{
                        rotate: isClosed ? 90 : 0,
                        x: shaking ? [0, -3, 3, -3, 3, 0] : 0
                    }}
                    transition={{ type: 'spring', stiffness: 200, damping: 20 }}
                >
                    <div className="handle-grip" />
                </motion.div>
                <div className="handle-labels">
                    <span className={`handle-label ${!isClosed ? 'active' : ''}`}>OFF</span>
                    <span className={`handle-label ${isClosed ? 'active' : ''}`}>ON</span>
                </div>
            </div>

            {/* 状态指示器 */}
            <div className="device-indicators">
                <div className={`indicator ${isClosed ? 'closed' : 'open'}`}>
                    <span className="indicator-label">{isClosed ? 'ON' : 'OFF'}</span>
                </div>
                <span className="device-type-label">固定式</span>
            </div>

            {/* 控制按钮 */}
            {isSelected && (
                <motion.div
                    className="device-controls"
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                >
                    <div className="control-row">
                        <motion.button
                            className={`btn btn-sm ${isClosed ? 'btn-danger' : 'btn-success'} ${shaking ? 'shake' : ''}`}
                            onClick={(e) => { e.stopPropagation(); handleToggle(); }}
                            disabled={isAnimating}
                            animate={buttonPressed ? { scale: 0.9 } : { scale: 1 }}
                            transition={{ duration: 0.1 }}
                        >
                            {isAnimating ? '旋转中...' : (isClosed ? '↶ 旋转至 OFF' : '↷ 旋转至 ON')}
                        </motion.button>
                    </div>
                    {/* 错误提示 */}
                    {lastResult && !lastResult.success && (
                        <motion.div
                            className="error-hint"
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            style={{ color: '#ef4444', fontSize: '11px', marginTop: '4px' }}
                        >
                            ⚠ {lastResult.message || '操作失败'}
                        </motion.div>
                    )}
                </motion.div>
            )}
        </motion.div>
    );
}

