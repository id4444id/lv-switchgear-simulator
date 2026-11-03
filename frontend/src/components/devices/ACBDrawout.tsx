/**
 * ACB_Drawout - 抽出式空气断路器组件
 * 对应设备类型: ACB_DRAWOUT
 */

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import type { BreakerState, Action } from '../../types';
import './devices.css';

interface ACBDrawoutProps {
    deviceId: string;
    label: string;
    state: BreakerState;
    isSelected: boolean;
    onAction: (action: Action) => void;
    onClick: () => void;
}

export function ACBDrawout({
    deviceId,
    label,
    state,
    isSelected,
    onAction,
    onClick,
}: ACBDrawoutProps) {
    const [isCharging, setIsCharging] = useState(false);
    const [isCharged, setIsCharged] = useState(false);

    const { contact, pos } = state;
    const isClosed = contact === 'CLOSED';
    const isConnected = pos === 'CONNECTED';
    const isDisconnected = pos === 'DISCONNECTED';

    // 储能操作
    const handleCharge = () => {
        if (!isConnected || isClosed) return;
        setIsCharging(true);
        setTimeout(() => {
            setIsCharging(false);
            setIsCharged(true);
        }, 800);
    };

    // 合闸
    const handleClose = () => {
        if (!isConnected || !isCharged || isClosed) return;
        onAction({ type: 'CLOSE', deviceId });
        setIsCharged(false);
    };

    // 分闸
    const handleOpen = () => {
        if (!isClosed) return;
        onAction({ type: 'OPEN', deviceId });
    };

    // 摇入
    const handleRackIn = () => {
        if (isClosed) return;
        onAction({ type: 'RACK_IN', deviceId });
        setIsCharged(false);
    };

    // 摇出
    const handleRackOut = () => {
        if (isClosed) return;
        onAction({ type: 'RACK_OUT', deviceId });
        setIsCharged(false);
    };

    return (
        <motion.div
            className={`device-card acb-drawout ${isSelected ? 'selected' : ''}`}
            onClick={onClick}
            whileHover={{ scale: 1.02 }}
            transition={{ duration: 0.15 }}
        >
            {/* 设备标题 */}
            <div className="device-header">
                <span className="device-id">{deviceId}</span>
                <span className="device-label">{label}</span>
            </div>

            {/* 状态指示器 */}
            <div className="device-indicators">
                <div className={`indicator ${isClosed ? 'closed' : 'open'}`}>
                    <span className="indicator-label">{isClosed ? 'ON' : 'OFF'}</span>
                </div>
                <div className="position-indicator">
                    <span className={`pos-dot ${pos === 'CONNECTED' ? 'active' : ''}`}>C</span>
                    <span className={`pos-dot ${pos === 'TEST' ? 'active' : ''}`}>T</span>
                    <span className={`pos-dot ${pos === 'DISCONNECTED' ? 'active' : ''}`}>D</span>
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
                        {/* 摇入/摇出按钮 */}
                        <div className="control-row">
                            <button
                                className="btn btn-outline btn-sm"
                                onClick={(e) => { e.stopPropagation(); handleRackIn(); }}
                                disabled={isClosed || isConnected}
                            >
                                摇入 ↑
                            </button>
                            <button
                                className="btn btn-outline btn-sm"
                                onClick={(e) => { e.stopPropagation(); handleRackOut(); }}
                                disabled={isClosed || isDisconnected}
                            >
                                摇出 ↓
                            </button>
                        </div>

                        {/* 储能 */}
                        {isConnected && !isClosed && (
                            <div className="control-row">
                                <button
                                    className={`btn btn-outline btn-sm charge-btn ${isCharging ? 'charging' : ''} ${isCharged ? 'charged' : ''}`}
                                    onClick={(e) => { e.stopPropagation(); handleCharge(); }}
                                    disabled={isCharged || isCharging}
                                >
                                    {isCharging ? '储能中...' : isCharged ? '已储能 ✓' : '手动储能'}
                                </button>
                            </div>
                        )}

                        {/* 合闸/分闸按钮 */}
                        <div className="control-row main-controls">
                            <button
                                className="btn btn-danger btn-sm"
                                onClick={(e) => { e.stopPropagation(); handleOpen(); }}
                                disabled={!isClosed}
                            >
                                分闸 OFF
                            </button>
                            <button
                                className="btn btn-success btn-sm"
                                onClick={(e) => { e.stopPropagation(); handleClose(); }}
                                disabled={!isConnected || !isCharged || isClosed}
                            >
                                合闸 ON
                            </button>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </motion.div>
    );
}
