/**
 * ATS_ASCO - ASCO 自动转换开关组件
 * 对应设备类型: ATS_ASCO_BYPASS
 * 外观: ASCO 7000系列控制器面板 + 蓝色旁路手柄
 * 
 * 优化: 使用 SimBridge.dispatch 获取执行结果，确保动画与状态同步
 */

import { useState, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useATSValidator } from '../../hooks/useActionValidator';
import type { ATSState, Action, ActionResult } from '../../types';
import { getSimBridge } from '../../bridge/SimBridge';
import './devices.css';

interface ATSASCOProps {
    deviceId: string;
    label: string;
    state: ATSState;
    isSelected: boolean;
    onAction?: (action: Action) => void;  // 可选：兼容旧代码
    onClick: () => void;
}

export function ATSASCO({
    deviceId,
    label,
    state,
    isSelected,
    onAction,
    onClick,
}: ATSASCOProps) {
    // 规则预检查
    const validation = useATSValidator(deviceId, state);

    const { mode, selectedSource, contacts } = state;
    const isOutputClosed = contacts.OUTPUT_ISOLATOR === 'CLOSED';
    const isNormalActive = selectedSource === 'NORMAL';
    const isEmergActive = selectedSource === 'EMERGENCY';

    // 动画状态
    const [isSwitching, setIsSwitching] = useState(false);
    const [pressedBtn, setPressedBtn] = useState<string | null>(null);
    const [shakingBtn, setShakingBtn] = useState<string | null>(null);
    const [lastError, setLastError] = useState<string | null>(null);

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
     * 切换电源 - break-before-make 延迟 + 结果处理
     */
    const handleSetSource = useCallback(async (source: 'NORMAL' | 'EMERGENCY') => {
        const canSet = source === 'NORMAL'
            ? validation.canSetNormal.allowed
            : validation.canSetEmergency.allowed;

        if (!canSet) {
            // 失败抖动
            setShakingBtn(source);
            setLastError((source === 'NORMAL'
                ? validation.canSetNormal.message
                : validation.canSetEmergency.message) ?? '操作被规则阻止');
            setTimeout(() => setShakingBtn(null), 400);
            return;
        }

        if (isSwitching) return;

        setPressedBtn(source);
        setIsSwitching(true);
        setLastError(null);

        // 按钮回弹
        setTimeout(() => setPressedBtn(null), 150);

        // break-before-make: 200ms 延迟
        await new Promise(resolve => setTimeout(resolve, 200));

        // 执行 dispatch 并获取结果
        const result = dispatchAction({
            type: 'ATS_SET_SOURCE',
            deviceId,
            payload: { source },
        });

        if (!result.success) {
            setShakingBtn(source);
            setLastError(result.message || '操作失败');
            setTimeout(() => setShakingBtn(null), 400);
        }

        setIsSwitching(false);
    }, [validation, isSwitching, deviceId, dispatchAction]);

    /**
     * 切换输出隔离器 - 结果处理
     */
    const handleToggleOutput = useCallback(async () => {
        const actionType = isOutputClosed ? 'ATS_OPEN_OUTPUT' : 'ATS_CLOSE_OUTPUT';
        const canOperate = isOutputClosed
            ? validation.canOpenOutput.allowed
            : validation.canCloseOutput.allowed;

        if (!canOperate) {
            setShakingBtn('output');
            setLastError((isOutputClosed
                ? validation.canOpenOutput.message
                : validation.canCloseOutput.message) ?? '操作被规则阻止');
            setTimeout(() => setShakingBtn(null), 400);
            return;
        }

        setPressedBtn('output');
        setLastError(null);

        // 按钮回弹
        setTimeout(() => setPressedBtn(null), 150);

        // 延迟后执行
        await new Promise(resolve => setTimeout(resolve, 150));

        // 执行 dispatch 并获取结果
        const result = dispatchAction({ type: actionType, deviceId });

        if (!result.success) {
            setShakingBtn('output');
            setLastError(result.message || '操作失败');
            setTimeout(() => setShakingBtn(null), 400);
        }
    }, [isOutputClosed, validation, deviceId, dispatchAction]);

    return (
        <motion.div
            className={`device-card ats-asco ${isSelected ? 'selected' : ''}`}
            onClick={onClick}
            whileHover={{ scale: 1.02 }}
            transition={{ duration: 0.15 }}
        >
            {/* 设备标题 */}
            <div className="device-header">
                <span className="device-id">{deviceId}</span>
                <span className="device-label">{label}</span>
            </div>

            {/* ASCO 控制器面板 */}
            <div className="asco-panel">
                {/* 模式显示 */}
                <div className="asco-mode">
                    <span className="mode-label">MODE</span>
                    <span className={`mode-value ${mode.toLowerCase()}`}>{mode}</span>
                </div>

                {/* 电源状态指示灯 */}
                <div className="asco-sources">
                    <div className={`source-indicator ${isNormalActive ? 'active' : ''}`}>
                        <div className={`led ${isNormalActive ? 'green' : 'off'}`} />
                        <span>NORMAL</span>
                    </div>
                    <div className={`source-indicator ${isEmergActive ? 'active' : ''}`}>
                        <div className={`led ${isEmergActive ? 'red' : 'off'}`} />
                        <span>EMERG</span>
                    </div>
                </div>

                {/* 输出状态 */}
                <div className="asco-output">
                    <span className="output-label">OUTPUT</span>
                    <div className={`output-status ${isOutputClosed ? 'closed' : 'open'}`}>
                        {isOutputClosed ? 'CLOSED' : 'OPEN'}
                    </div>
                </div>
            </div>

            {/* 触点状态显示 */}
            <div className="ats-contacts-display">
                <div className={`contact ${contacts.NORMAL_CONTACT === 'CLOSED' ? 'closed' : ''}`}>
                    N: {contacts.NORMAL_CONTACT}
                </div>
                <div className={`contact ${contacts.EMERG_CONTACT === 'CLOSED' ? 'closed' : ''}`}>
                    E: {contacts.EMERG_CONTACT}
                </div>
                <div className={`contact ${contacts.OUTPUT_ISOLATOR === 'CLOSED' ? 'closed' : ''}`}>
                    OUT: {contacts.OUTPUT_ISOLATOR}
                </div>
            </div>

            {/* 控制面板 */}
            <AnimatePresence>
                {isSelected && (
                    <motion.div
                        className="device-controls"
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                    >
                        {/* 电源选择 - 带动画 */}
                        <div className="control-row source-select">
                            <motion.button
                                className={`btn btn-sm ${isNormalActive ? 'btn-primary' : 'btn-outline'} ${!validation.canSetNormal.allowed ? 'btn-disabled' : ''}`}
                                onClick={(e) => { e.stopPropagation(); handleSetSource('NORMAL'); }}
                                disabled={isSwitching}
                                title={validation.canSetNormal.message}
                                animate={{
                                    scale: pressedBtn === 'NORMAL' ? 0.9 : 1,
                                    x: shakingBtn === 'NORMAL' ? [0, -4, 4, -4, 4, 0] : 0
                                }}
                                transition={{ duration: shakingBtn === 'NORMAL' ? 0.4 : 0.1 }}
                            >
                                {isSwitching && selectedSource !== 'NORMAL' ? '切换中...' : '常用源 (N)'}
                            </motion.button>
                            <motion.button
                                className={`btn btn-sm ${isEmergActive ? 'btn-danger' : 'btn-outline'} ${!validation.canSetEmergency.allowed ? 'btn-disabled' : ''}`}
                                onClick={(e) => { e.stopPropagation(); handleSetSource('EMERGENCY'); }}
                                disabled={isSwitching}
                                title={validation.canSetEmergency.message}
                                animate={{
                                    scale: pressedBtn === 'EMERGENCY' ? 0.9 : 1,
                                    x: shakingBtn === 'EMERGENCY' ? [0, -4, 4, -4, 4, 0] : 0
                                }}
                                transition={{ duration: shakingBtn === 'EMERGENCY' ? 0.4 : 0.1 }}
                            >
                                {isSwitching && selectedSource !== 'EMERGENCY' ? '切换中...' : '应急源 (E)'}
                            </motion.button>
                        </div>

                        {/* 输出隔离器 - 带动画 */}
                        <div className="control-row">
                            <motion.button
                                className={`btn btn-sm ${isOutputClosed ? 'btn-warning' : 'btn-success'} ${!(isOutputClosed ? validation.canOpenOutput.allowed : validation.canCloseOutput.allowed) ? 'btn-disabled' : ''}`}
                                onClick={(e) => { e.stopPropagation(); handleToggleOutput(); }}
                                title={isOutputClosed ? validation.canOpenOutput.message : validation.canCloseOutput.message}
                                animate={{
                                    scale: pressedBtn === 'output' ? 0.9 : 1,
                                    x: shakingBtn === 'output' ? [0, -4, 4, -4, 4, 0] : 0
                                }}
                                transition={{ duration: shakingBtn === 'output' ? 0.4 : 0.1 }}
                            >
                                {isOutputClosed ? '断开输出隔离器' : '闭合输出隔离器'}
                            </motion.button>
                        </div>
                        {/* 错误提示 */}
                        {lastError && (
                            <motion.div
                                className="error-hint"
                                initial={{ opacity: 0 }}
                                animate={{ opacity: 1 }}
                                style={{ color: '#ef4444', fontSize: '11px', marginTop: '8px', textAlign: 'center' }}
                            >
                                ⚠ {lastError}
                            </motion.div>
                        )}
                    </motion.div>
                )}
            </AnimatePresence>
        </motion.div>
    );
}
