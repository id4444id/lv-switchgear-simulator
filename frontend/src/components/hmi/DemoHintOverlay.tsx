/**
 * Demo Mode Educational Hint Overlay
 * 演示模式教学提示浮层 - 在相机聚焦时显示操作说明
 */

import type { CourseView } from 'lv-switchgear-sim-core';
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
    AlertTriangle,
    Lightbulb
} from 'lucide-react';
import './DemoHintOverlay.css';

// 操作类型符号映射 - 使用 Lucide 图标
const ACTION_ICONS: Record<string, { icon: ReactNode; color: string; label: string }> = {
    'OPEN': { icon: <CircleDot size={24} />, color: '#ef4444', label: '分闸' },
    'CLOSE': { icon: <Circle size={24} />, color: '#22c55e', label: '合闸' },
    'RACK_IN': { icon: <Wrench size={24} />, color: '#3b82f6', label: '摇入' },
    'RACK_OUT': { icon: <ArrowDown size={24} />, color: '#f59e0b', label: '摇出' },
    'LOTO_TAG_ON': { icon: <Lock size={24} />, color: '#dc2626', label: '挂牌' },
    'LOTO_TAG_OFF': { icon: <Unlock size={24} />, color: '#16a34a', label: '摘牌' },
    'CHARGE': { icon: <Zap size={24} />, color: '#8b5cf6', label: '储能' },
};

const DEFAULT_ACTION = { icon: <Settings size={24} />, color: '#64748b', label: '操作' };

// 安全提示映射 - 使用图标组件
const SAFETY_NOTES: Record<string, { icon: ReactNode; text: string }> = {
    'RACK_OUT': { icon: <AlertTriangle size={16} />, text: '必须先分闸才能摇出' },
    'RACK_IN': { icon: <AlertTriangle size={16} />, text: '确认断路器处于分闸状态' },
    'CLOSE': { icon: <AlertTriangle size={16} />, text: '确认一次回路无接地、短路' },
    'LOTO_TAG_ON': { icon: <AlertTriangle size={16} />, text: '挂牌后禁止合闸操作' },
    'OPEN': { icon: <Lightbulb size={16} />, text: '分闸不直接消耗合闸弹簧储能；再次合闸前仍需检查就绪条件' },
};

// 操作说明映射
const ACTION_DESCRIPTIONS: Record<string, string> = {
    'OPEN': '按下红色 Push OFF 按钮，断路器分闸断开负荷',
    'CLOSE': '按下 Push ON 按钮请求合闸，是否向负荷送电取决于位置和供电路径',
    'RACK_IN': '按本教学配置摇入一档，完成后确认位置指示',
    'RACK_OUT': '按本教学配置摇出一档，完成后确认位置指示',
    'LOTO_TAG_ON': '悬挂"禁止合闸"警示牌，锁定操作把手',
    'LOTO_TAG_OFF': '核对所属作业及解除条件后摘除警示牌',
    'CHARGE': '操作储能手柄，为合闸弹簧充能',
};

interface DemoHintOverlayProps {
    courseView?: CourseView | null;
    deviceId: string;
    deviceLabel: string;
    actionType: string;
    stepNumber: number;
    totalSteps: number;
    visible: boolean;
}

export function DemoHintOverlay({
    deviceId,
    deviceLabel,
    actionType,
    stepNumber,
    totalSteps,
    visible,
    courseView,
}: DemoHintOverlayProps) {
    const actionInfo = ACTION_ICONS[actionType] || DEFAULT_ACTION;
    const safetyNote = SAFETY_NOTES[actionType];
    const description = courseView?.hint ?? ACTION_DESCRIPTIONS[actionType] ?? '执行此操作';
    if (courseView && !courseView.policy.hints) return null;

    return (
        <AnimatePresence>
            {visible && (
                <motion.div
                    className="demo-hint-overlay"
                    initial={{ opacity: 0, y: 20, scale: 0.95 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -20, scale: 0.95 }}
                    transition={{ duration: 0.4, ease: 'easeOut' }}
                >
                    {/* 步骤进度 */}
                    <div className="hint-progress">
                        <span className="progress-text">步骤 {stepNumber}/{totalSteps}</span>
                        <div className="progress-bar">
                            <div
                                className="progress-fill"
                                style={{ width: `${(stepNumber / totalSteps) * 100}%` }}
                            />
                        </div>
                    </div>

                    {/* 设备信息 */}
                    <div className="hint-device">
                        <span className="device-id">{deviceId}</span>
                        <span className="device-label">{deviceLabel}</span>
                    </div>

                    {/* 操作类型大图标 + 动画演示 */}
                    <div className="hint-action" style={{ '--action-color': actionInfo.color } as React.CSSProperties}>
                        <span className="action-icon" style={{ color: actionInfo.color }}>
                            {actionInfo.icon}
                        </span>
                        <span className="action-label">{actionInfo.label}</span>

                        {/* 操作动画演示 */}
                        <div className="action-animation">
                            {(actionType === 'RACK_IN' || actionType === 'RACK_OUT') && (
                                <div className="anim-racking">
                                    <div className="anim-handle-socket" />
                                    <div className={`anim-handle ${actionType === 'RACK_IN' ? 'rotate-cw' : 'rotate-ccw'}`}>
                                        <div className="anim-handle-shaft" />
                                        <div className="anim-handle-grip" />
                                    </div>
                                    <span className="anim-label">{actionType === 'RACK_IN' ? '顺时针' : '逆时针'}旋转</span>
                                </div>
                            )}
                            {(actionType === 'OPEN' || actionType === 'CLOSE') && (
                                <div className="anim-button-press">
                                    <div className={`anim-push-button ${actionType === 'OPEN' ? 'red' : 'green'} pressing`}>
                                        <span>{actionType === 'OPEN' ? 'O' : 'I'}</span>
                                    </div>
                                    <span className="anim-label">按压 {actionType === 'OPEN' ? 'Push OFF' : 'Push ON'} 按钮</span>
                                </div>
                            )}
                            {actionType === 'CHARGE' && (
                                <div className="anim-charge">
                                    <div className="anim-charge-handle pumping" />
                                    <span className="anim-label">上下拉动储能</span>
                                </div>
                            )}
                        </div>
                    </div>

                    {/* 操作说明 */}
                    <div className="hint-description">
                        {description}
                    </div>

                    {/* 安全提示 */}
                    {safetyNote && (
                        <motion.div
                            className="hint-safety"
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            transition={{ delay: 0.3 }}
                        >
                            <span style={{ marginRight: 6, verticalAlign: 'middle' }}>{safetyNote.icon}</span>
                            {safetyNote.text}
                        </motion.div>
                    )}

                    {/* 键盘提示 */}
                    <div className="hint-keyboard">
                        <span className="key">Enter</span> 执行操作
                        <span className="key">Esc</span> 跳过
                    </div>
                </motion.div>
            )}
        </AnimatePresence>
    );
}

export default DemoHintOverlay;
