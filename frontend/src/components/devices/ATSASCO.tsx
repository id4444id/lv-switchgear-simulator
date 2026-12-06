/**
 * ATS_ASCO - 教学自动转换开关组件
 * 对应设备类型: ATS_ASCO_BYPASS
 * 内部历史组件名保留；没有现场品牌/7000系列或旁路接线确认，不据此赋予真实品牌能力
 * 
 * 优化: 使用 SimBridge.dispatch 获取执行结果，确保动画与状态同步
 */

import { useState, useCallback } from 'react';
import { useActionOrchestrator } from '../../hooks/useActionOrchestrator';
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
    onAction?: (action: Action) => ActionResult | void;  // 页面唯一命令入口
    onClick: () => void;
    highlightAction?: string;
}

export function ATSASCO({
    deviceId,
    label,
    state,
    isSelected,
    onAction,
    onClick,
    highlightAction,
}: ATSASCOProps) {
    // 规则预检查
    const validation = useATSValidator(deviceId, state);

    const { mode, selectedSource, contacts } = state;
    const profile = getSimBridge().getDeviceProfile(deviceId);
    const isOutputClosed = contacts.OUTPUT_ISOLATOR === 'CLOSED';
    const isNormalActive = selectedSource === 'NORMAL';
    const isEmergActive = selectedSource === 'EMERGENCY';

    const [requestedSource, setRequestedSource] = useState<'NORMAL' | 'EMERGENCY' | 'output'>('NORMAL');
    /**
     * 执行 dispatch 并返回结果：有 onAction 时只走页面入口一次；
     * 没有时回退到 SimBridge。不再双重派发。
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

    const orchestrator = useActionOrchestrator({ deviceId, onAction: dispatchAction,
        getValidation: () => ({ allowed: true }) });
    const isSwitching = orchestrator.isBusy;
    const pressedBtn = isSwitching ? orchestrator.currentAction === 'ATS_SET_SOURCE' ? requestedSource : 'output' : null;
    const lastError = orchestrator.lastResult?.success === false ? orchestrator.lastResult.message ?? '操作未完成' : null;
    const shakingBtn = orchestrator.phase === 'REJECTED' ? requestedSource : null;
    const handleSetSource = (source: 'NORMAL' | 'EMERGENCY') => {
        setRequestedSource(source);
        void orchestrator.runAction('ATS_SET_SOURCE', { source });
    };
    const handleToggleOutput = () => { setRequestedSource('output'); void orchestrator.runAction(isOutputClosed ? 'ATS_OPEN_OUTPUT' : 'ATS_CLOSE_OUTPUT'); };
    const handleToggleMode = () => { void orchestrator.runAction('ATS_SET_MODE', { mode: mode === 'AUTO' ? 'MANUAL' : 'AUTO' }); };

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

            <p className="console-note">{profile?.title ?? '教学ATS'} · {String(profile?.parameters.identitySource ?? '现场型号与接线待核')}</p>
            {/* 教学控制器面板 */}
            <div className="asco-panel">
                {/* 模式显示 */}
                <div className="asco-mode">
                    <span className="mode-label">MODE</span>
                    <span className={`mode-value ${mode.toLowerCase()}`}>{mode}</span>
                </div>

                <p className="console-note">选源指示（不代表源侧有电）</p>
                {/* 当前选源；实际供电由统一带电投影判断 */}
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
                        <div className="control-row">
                            <motion.button className="btn btn-sm btn-outline" onClick={(e) => { e.stopPropagation(); handleToggleMode(); }}
                                disabled={isSwitching} title="自动/手动模式只改变控制方式，不改变 ATS 接点">
                                模式：{mode}（切至 {mode === 'AUTO' ? 'MANUAL' : 'AUTO'}）
                            </motion.button>
                        </div>
                        {/* 电源选择 - 带动画 */}
                        <div className={`control-row source-select ${highlightAction === 'ATS_SET_SOURCE' ? 'highlight' : ''}`}>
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
                        <div className={`control-row output-control ${highlightAction === 'ATS_CLOSE_OUTPUT' || highlightAction === 'ATS_OPEN_OUTPUT' ? 'highlight' : ''}`}>
                            <motion.button
                                className={`btn btn-sm ${isOutputClosed ? 'btn-warning' : 'btn-success'} ${!(isOutputClosed ? validation.canOpenOutput.allowed : validation.canCloseOutput.allowed) ? 'btn-disabled' : ''}`}
                                onClick={(e) => { e.stopPropagation(); handleToggleOutput(); }}
                                disabled={orchestrator.isBusy}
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
                        <p role="status" className="console-note">操作阶段：{orchestrator.phaseLabel}{orchestrator.committed ? ' · 已提交内核' : ''}</p>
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
