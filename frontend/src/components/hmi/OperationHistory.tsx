/**
 * Operation History Panel
 * 操作历史记录面板 - 显示最近操作列表
 */

import type { ReactNode } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
    CircleDot,
    Circle,
    Wrench,
    ArrowDown,
    Lock,
    Unlock,
    Zap,
    Settings,
    ClipboardList,
    Check,
    X
} from 'lucide-react';
import './OperationHistory.css';

export interface OperationRecord {
    id: string;
    deviceId: string;
    actionType: string;
    requestedSource?: string;
    timestamp: number;
    success: boolean;
    message?: string;
}

interface OperationHistoryProps {
    operations: OperationRecord[];
    maxItems?: number;
}

// 操作类型标签 - 使用 Lucide 图标
const ACTION_LABELS: Record<string, { label: string; icon: ReactNode; color: string }> = {
    'OPEN': { label: '分闸', icon: <CircleDot size={16} />, color: '#ef4444' },
    'CLOSE': { label: '合闸', icon: <Circle size={16} />, color: '#22c55e' },
    'RACK_IN': { label: '摇入', icon: <Wrench size={16} />, color: '#3b82f6' },
    'RACK_OUT': { label: '摇出', icon: <ArrowDown size={16} />, color: '#f59e0b' },
    'LOTO_TAG_ON': { label: '挂牌', icon: <Lock size={16} />, color: '#dc2626' },
    'LOTO_TAG_OFF': { label: '摘牌', icon: <Unlock size={16} />, color: '#16a34a' },
    'ATS_SET_SOURCE': { label: 'ATS选择源', icon: <Settings size={16} />, color: '#3b82f6' },
    'ATS_CLOSE_OUTPUT': { label: 'ATS闭合输出', icon: <Circle size={16} />, color: '#22c55e' },
    'ATS_OPEN_OUTPUT': { label: 'ATS断开输出', icon: <CircleDot size={16} />, color: '#ef4444' },
    'CHARGE': { label: '储能', icon: <Zap size={16} />, color: '#8b5cf6' },
    'KEY_INSERT': { label: '插入钥匙', icon: <Lock size={16} />, color: '#64748b' },
    'KEY_REMOVE': { label: '拔出钥匙', icon: <Unlock size={16} />, color: '#64748b' },
    'SWITCH_ON': { label: '开关闭合', icon: <Circle size={16} />, color: '#22c55e' },
    'SWITCH_OFF': { label: '开关断开', icon: <CircleDot size={16} />, color: '#ef4444' },
    'RESET_PROTECTION': { label: '保护指示复位', icon: <Settings size={16} />, color: '#64748b' },
    'RESET_TRIP': { label: '机械复位', icon: <Settings size={16} />, color: '#64748b' },
};

const DEFAULT_ACTION = { label: '操作', icon: <Settings size={16} />, color: '#64748b' };

export function OperationHistory({ operations, maxItems = 10 }: OperationHistoryProps) {
    const displayOps = operations.slice(-maxItems).reverse();

    const formatTime = (timestamp: number) => {
        const date = new Date(timestamp);
        return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    };

    return (
        <div className="operation-history">
            <div className="history-header">
                <span className="history-title">
                    <ClipboardList size={16} style={{ marginRight: 6, verticalAlign: 'middle' }} />
                    操作历史
                </span>
                <span className="history-count">{operations.length}</span>
            </div>

            <div className="history-list">
                <AnimatePresence>
                    {displayOps.length === 0 ? (
                        <div className="history-empty">暂无操作记录</div>
                    ) : (
                        displayOps.map((op, index) => {
                            const actionInfo = ACTION_LABELS[op.actionType] || DEFAULT_ACTION;
                            return (
                                <motion.div
                                    key={op.id}
                                    className={`history-item ${op.success ? 'success' : 'blocked'}`}
                                    initial={{ opacity: 0, x: -20 }}
                                    animate={{ opacity: 1, x: 0 }}
                                    exit={{ opacity: 0, height: 0 }}
                                    transition={{ delay: index * 0.05 }}
                                >
                                    <div className="item-icon" style={{ color: actionInfo.color }}>
                                        {actionInfo.icon}
                                    </div>
                                    <div className="item-content">
                                        <div className="item-main">
                                            <span className="item-device">{op.deviceId}</span>
                                            <span className="item-action">{actionInfo.label}{op.requestedSource ? ` (${op.requestedSource})` : ''}</span>
                                        </div>
                                        {!op.success && op.message && (
                                            <div className="item-error">{op.message}</div>
                                        )}
                                    </div>
                                    <div className="item-meta">
                                        <span className={`item-status ${op.success ? 'ok' : 'fail'}`}>
                                            {op.success ? <Check size={14} /> : <X size={14} />}
                                        </span>
                                        <span className="item-time">{formatTime(op.timestamp)}</span>
                                    </div>
                                </motion.div>
                            );
                        })
                    )}
                </AnimatePresence>
            </div>
        </div>
    );
}

export default OperationHistory;
