import React, { useState, useCallback, useEffect, useRef } from 'react';
import { useBreakerValidator } from '../../hooks/useActionValidator';
import { getSimBridge } from '../../bridge/SimBridge';
import { DeviceHelpPanel } from './DeviceHelpPanel';
import type { BreakerState, Action, KeyState } from '../../types';
import './MasterpactPanel.css';
import './DemoHighlight.css';
interface MasterpactPanelProps {
    deviceId: string;
    state: BreakerState;
    label: string;
    rating?: string;
    cabinetType?: string; // 设备类型: main, tie, switch, ats, gen 等
    electricalData?: { I1: number; I2: number; I3: number };
    onAction: (action: Action) => void;
    onClose: () => void;
    onEnterFirstPerson?: () => void;
    highlightAction?: string; // 当前需要高亮的操作 (demo模式)
}

/**
 * 施耐德 Masterpact MT32 H1 框架断路器操作面板
 * 基于真实设备照片设计
 * 
 * 主要组件:
 * - MicroLogic 5.0 E 控制单元
 * - 红色 Push OFF / 绿色 Push ON 按钮
 * - 储能手柄及状态指示
 * - 位置指示器 (Connected/Test/Disconnected)
 * - 机械复位按钮
 */
export const MasterpactPanel: React.FC<MasterpactPanelProps> = ({
    deviceId,
    state,
    label,
    rating = '3200A',
    cabinetType = 'main',
    electricalData,
    onAction,
    onClose,
    onEnterFirstPerson,
    highlightAction
}) => {
    const [isCharging, setIsCharging] = useState(false);
    const [chargeProgress, setChargeProgress] = useState(0);

    // 钥匙联锁：本设备关联的钥匙及当前位置（block 档钥匙未插入时合闸会被内核 KEY_INTERLOCK 拒绝）
    const linkedKeys: KeyState[] = Object.values(getSimBridge().getState().keys ?? {})
        .filter(k => k.linkedDevices.includes(deviceId));

    // 规则预检查 - 包含本地条件和规则引擎检查
    const validation = useBreakerValidator(deviceId, state);

    // 状态计算 (用于 UI 显示)
    const isOn = state.contact === 'CLOSED';
    const isConnected = state.pos === 'CONNECTED';
    const isTest = state.pos === 'TEST';
    const isDisconnected = state.pos === 'DISCONNECTED';
    const isLocked = state.tag_LOTO === 'ON';
    const isCharged = state.charged !== false;
    const isTripped = state.trip_state === 'TRIPPED';

    // 按钮动画状态
    const [pressedButton, setPressedButton] = useState<string | null>(null);
    const [shakingButton, setShakingButton] = useState<string | null>(null);
    const [flashSuccess, setFlashSuccess] = useState<string | null>(null);

    // 上一次状态用于检测变化
    const prevStateRef = useRef<BreakerState | null>(null);

    // 检测状态变化并播放成功动画
    useEffect(() => {
        const prevState = prevStateRef.current;
        if (prevState) {
            // 触点状态变化（setState 延后到微任务，避免渲染期同步级联）
            if (prevState.contact !== state.contact) {
                queueMicrotask(() => {
                    setFlashSuccess('contact');
                    setTimeout(() => setFlashSuccess(null), 600);
                });
            }
            // 位置变化（延后到微任务）
            if (prevState.pos !== state.pos) {
                queueMicrotask(() => {
                    setFlashSuccess('position');
                    setTimeout(() => setFlashSuccess(null), 500);
                });
            }
            // 储能完成（延后到微任务）
            if (prevState.charged === false && state.charged !== false) {
                queueMicrotask(() => {
                    setFlashSuccess('charged');
                    setTimeout(() => setFlashSuccess(null), 800);
                });
            }
        }
        prevStateRef.current = state;
    }, [state.contact, state.pos, state.charged]);

    // 手动储能动画
    const handleCharge = () => {
        if (isCharging) return;
        setIsCharging(true);
        setChargeProgress(0);

        const interval = setInterval(() => {
            setChargeProgress(prev => {
                if (prev >= 100) {
                    clearInterval(interval);
                    setIsCharging(false);
                    // 派发 CHARGE 事件到仿真内核
                    onAction({ type: 'CHARGE', deviceId });
                    return 100;
                }
                return prev + 15; // 模拟6-8次下拉
            });
        }, 200);
    };

    // 合闸操作 - 带动画
    const handleClose = useCallback(() => {
        if (!validation.canClose.allowed) {
            // 失败时抖动
            setShakingButton('close');
            setTimeout(() => setShakingButton(null), 400);
            return;
        }
        // 按下动画
        setPressedButton('close');
        setTimeout(() => {
            setPressedButton(null);
            onAction({ type: 'CLOSE', deviceId });
        }, 150);
    }, [validation.canClose.allowed, deviceId, onAction]);

    // 分闸操作 - 带动画
    const handleOpen = useCallback(() => {
        if (!validation.canOpen.allowed) {
            setShakingButton('open');
            setTimeout(() => setShakingButton(null), 400);
            return;
        }
        setPressedButton('open');
        setTimeout(() => {
            setPressedButton(null);
            onAction({ type: 'OPEN', deviceId });
        }, 150);
    }, [validation.canOpen.allowed, deviceId, onAction]);

    // 摇进/摇出操作 - 使用规则预检查
    const handleRack = (direction: 'in' | 'out') => {
        const canRack = direction === 'in' ? validation.canRackIn.allowed : validation.canRackOut.allowed;
        if (!canRack) return;
        const actionType = direction === 'in' ? 'RACK_IN' : 'RACK_OUT';
        onAction({ type: actionType, deviceId });
    };

    // 挂牌/摘牌操作 - 使用规则预检查
    const handleToggleLOTO = () => {
        const canToggle = isLocked ? validation.canRemoveLOTO.allowed : validation.canAttachLOTO.allowed;
        if (!canToggle) return;
        onAction({
            type: isLocked ? 'LOTO_TAG_OFF' : 'LOTO_TAG_ON',
            deviceId
        });
    };

    return (
        <div className="masterpact-overlay" onClick={onClose}>
            <div className="masterpact-panel" onClick={e => e.stopPropagation()}>
                {/* 顶部标题栏 */}
                <div className="panel-header">
                    <div className="header-left">
                        <span className="schneider-logo">Schneider</span>
                        <span className="device-id">{deviceId}</span>
                    </div>
                    <div className="header-center">
                        <span className="device-label">{label}</span>
                    </div>
                    <button className="close-btn" onClick={onClose}>×</button>
                </div>

                {/* 主面板区域 */}
                <div className="panel-body">
                    {/* 左侧 - MicroLogic 控制单元 */}
                    <div className="micrologic-section">
                        <div className="reset-button-area">
                            <button
                                className={`reset-btn ${isTripped ? 'active' : ''}`}
                                title="机械复位"
                                onClick={() => isTripped && onAction({ type: 'RESET_TRIP', deviceId })}
                                disabled={!isTripped}
                            >
                                Reset
                            </button>
                            <div className={`reset-indicator ${isTripped ? 'tripped' : ''}`} />
                        </div>

                        <DeviceHelpPanel deviceId={deviceId} />

                        {linkedKeys.length > 0 && (
                            <div className="key-interlock-area" style={{ marginTop: 8, fontSize: 11 }}>
                                <div style={{ color: '#94a3b8', marginBottom: 4 }}>钥匙联锁</div>
                                {linkedKeys.map(k => {
                                    const inserted = k.location === deviceId;
                                    const atOperator = k.location === 'OPERATOR';
                                    return (
                                        <div key={k.keyId} style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                                            <span style={{ fontFamily: 'monospace', color: '#cbd5e1' }}>{k.keyId}</span>
                                            <span style={{ color: inserted ? '#22c55e' : '#f97316' }}>
                                                {inserted ? '已插入' : atOperator ? '在操作员手中' : `在 ${k.location}`}
                                            </span>
                                            {inserted && (
                                                <button
                                                    className="key-btn"
                                                    style={{ fontSize: 10, padding: '2px 6px', cursor: isOn ? 'not-allowed' : 'pointer' }}
                                                    title={isOn ? '合闸状态下不能拔出钥匙' : '拔出钥匙'}
                                                    disabled={isOn}
                                                    onClick={() => onAction({ type: 'KEY_REMOVE', deviceId, payload: { keyId: k.keyId } } as Action)}
                                                >
                                                    拔出
                                                </button>
                                            )}
                                            {atOperator && (
                                                <button
                                                    className="key-btn"
                                                    style={{ fontSize: 10, padding: '2px 6px', cursor: 'pointer' }}
                                                    onClick={() => onAction({ type: 'KEY_INSERT', deviceId, payload: { keyId: k.keyId } } as Action)}
                                                >
                                                    插入
                                                </button>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}

                        <div className="micrologic-unit">
                            <div className="micrologic-header">MicroLogic 5.0 E<span style={{ fontSize: 9, color: '#64748b', marginLeft: 6 }}>（读数为教学示意值）</span></div>
                            <div className="lcd-display">
                                <div className="lcd-row">
                                    <span className="lcd-label">I1</span>
                                    <span className="lcd-value">{isOn ? (electricalData?.I1?.toFixed(2) || '2.35') : '0.00'}</span>
                                    <span className="lcd-unit">kA</span>
                                </div>
                                <div className="lcd-row">
                                    <span className="lcd-label">I2</span>
                                    <span className="lcd-value">{isOn ? (electricalData?.I2?.toFixed(2) || '2.31') : '0.00'}</span>
                                    <span className="lcd-unit">kA</span>
                                </div>
                                <div className="lcd-row">
                                    <span className="lcd-label">I3</span>
                                    <span className="lcd-value">{isOn ? (electricalData?.I3?.toFixed(2) || '2.28') : '0.00'}</span>
                                    <span className="lcd-unit">kA</span>
                                </div>
                            </div>
                            <div className="micrologic-buttons">
                                <button className="ml-btn">◀</button>
                                <button className="ml-btn">▲</button>
                                <button className="ml-btn">▼</button>
                                <button className="ml-btn">▶</button>
                            </div>
                        </div>
                    </div>

                    {/* 中央 - 断路器本体 */}
                    <div className="breaker-section">
                        {/* 操作按钮 - 根据设备类型显示不同界面 */}
                        <div className="control-buttons">
                            {cabinetType === 'switch' ? (
                                /* 旋转开关界面 */
                                <>
                                    <button
                                        className={`push-btn off-btn ${isOn ? '' : 'active'} ${highlightAction === 'SWITCH_OFF' ? 'highlight' : ''} ${pressedButton === 'open' ? 'pressed' : ''}`}
                                        onClick={() => {
                                            onAction({ type: 'SWITCH_OFF', deviceId });
                                            setPressedButton('open');
                                            setTimeout(() => setPressedButton(null), 200);
                                        }}
                                        disabled={!isOn}
                                    >
                                        <span className="btn-icon">○</span>
                                        <span className="btn-label">OFF</span>
                                    </button>
                                    <button
                                        className={`push-btn on-btn ${isOn ? 'active' : ''} ${highlightAction === 'SWITCH_ON' ? 'highlight' : ''} ${pressedButton === 'close' ? 'pressed' : ''}`}
                                        onClick={() => {
                                            onAction({ type: 'SWITCH_ON', deviceId });
                                            setPressedButton('close');
                                            setTimeout(() => setPressedButton(null), 200);
                                        }}
                                        disabled={isOn}
                                    >
                                        <span className="btn-icon">●</span>
                                        <span className="btn-label">ON</span>
                                    </button>
                                </>
                            ) : (
                                /* 标准断路器 Push OFF/ON 按钮 */
                                <>
                                    <button
                                        className={`push-btn off-btn ${!validation.canOpen.allowed ? 'disabled' : ''} ${highlightAction === 'OPEN' ? 'highlight' : ''} ${pressedButton === 'open' ? 'pressed' : ''} ${shakingButton === 'open' ? 'shake' : ''}`}
                                        onClick={handleOpen}
                                        title={validation.canOpen.message}
                                    >
                                        <span className="btn-icon">O</span>
                                        <span className="btn-label">Push OFF</span>
                                    </button>
                                    <button
                                        className={`push-btn on-btn ${!validation.canClose.allowed ? 'disabled' : ''} ${highlightAction === 'CLOSE' ? 'highlight' : ''} ${pressedButton === 'close' ? 'pressed' : ''} ${shakingButton === 'close' ? 'shake' : ''}`}
                                        onClick={handleClose}
                                        title={validation.canClose.message}
                                    >
                                        <span className="btn-icon">I</span>
                                        <span className="btn-label">Push ON</span>
                                    </button>
                                </>
                            )}
                        </div>

                        {/* 断路器本体 */}
                        <div className={`breaker-body ${isOn ? 'closed' : 'open'} ${isDisconnected ? 'racked-out' : ''}`}>
                            <div className="breaker-frame">
                                <div className="contact-indicator">
                                    <div className={`contact-status ${isTripped ? 'tripped' : (isOn ? 'on' : 'off')} ${flashSuccess === 'contact' ? 'flash-success' : ''}`}>
                                        {isTripped ? '!' : (isOn ? 'I' : 'O')}
                                    </div>
                                    <span className="contact-label">{isTripped ? 'TRIP' : (isOn ? 'ON' : 'OFF')}</span>
                                </div>
                                <div className="schneider-brand">
                                    <span>Schneider</span>
                                    <span className="brand-sub">Electric</span>
                                </div>
                            </div>
                        </div>

                        {/* 位置指示 */}
                        <div className="position-indicator">
                            <div className={`pos-item ${isConnected ? 'active' : ''} ${flashSuccess === 'position' && isConnected ? 'flash-success' : ''}`}>
                                <div className="pos-dot" />
                                <span>Connected</span>
                            </div>
                            <div className={`pos-item ${isTest ? 'active' : ''} ${flashSuccess === 'position' && isTest ? 'flash-success' : ''}`}>
                                <div className="pos-dot" />
                                <span>Test</span>
                            </div>
                            <div className={`pos-item ${isDisconnected ? 'active' : ''} ${flashSuccess === 'position' && isDisconnected ? 'flash-success' : ''}`}>
                                <div className="pos-dot" />
                                <span>Disconnected</span>
                            </div>
                        </div>

                        {/* MT32 位置触点指示 (CE/CT/CD) */}
                        <div className="position-contacts">
                            <span className="contacts-label">位置触点:</span>
                            <div className="contact-leds">
                                <div className={`contact-led ${state.position_contacts?.CE ? 'active' : ''}`} title="CE:Connected">
                                    CE
                                </div>
                                <div className={`contact-led ${state.position_contacts?.CT ? 'active' : ''}`} title="CT:Test">
                                    CT
                                </div>
                                <div className={`contact-led ${state.position_contacts?.CD ? 'active' : ''}`} title="CD:Disconnected">
                                    CD
                                </div>
                            </div>
                        </div>

                        {/* 接入状态 */}
                        <div className="engagement-status">
                            <div className={`engage-item ${state.engagement?.primary_clusters === 'ENGAGED' ? 'engaged' : ''}`}>
                                <span className="engage-label">一次:</span>
                                <span className="engage-value">{state.engagement?.primary_clusters === 'ENGAGED' ? '接入' : '断开'}</span>
                            </div>
                            <div className={`engage-item ${state.engagement?.secondary_control === 'ENGAGED' ? 'engaged' : ''}`}>
                                <span className="engage-label">二次:</span>
                                <span className="engage-value">{state.engagement?.secondary_control === 'ENGAGED' ? '接入' : '断开'}</span>
                            </div>
                        </div>
                    </div>

                    {/* 右侧 - 技术铭牌 */}
                    <div className="nameplate-section">
                        <div className="nameplate">
                            <div className="nameplate-header">
                                <span className="model">Masterpact</span>
                                <span className="type">MT32 H1</span>
                            </div>
                            <div className="nameplate-body">
                                <div className="spec-row">
                                    <span className="spec-label">Ui</span>
                                    <span className="spec-value">1000V</span>
                                </div>
                                <div className="spec-row">
                                    <span className="spec-label">Uimp</span>
                                    <span className="spec-value">12kV</span>
                                </div>
                                <div className="spec-row">
                                    <span className="spec-label">In</span>
                                    <span className="spec-value">{rating}</span>
                                </div>
                                <div className="spec-row">
                                    <span className="spec-label">Icu</span>
                                    <span className="spec-value">65kA</span>
                                </div>
                                <div className="spec-row">
                                    <span className="spec-label">Ics</span>
                                    <span className="spec-value">100%Icu</span>
                                </div>
                                <div className="spec-row">
                                    <span className="spec-label">Icw</span>
                                    <span className="spec-value">50kA(3s)</span>
                                </div>
                                <div className="spec-row">
                                    <span className="spec-label">Cat.</span>
                                    <span className="spec-value">B</span>
                                </div>
                            </div>
                            <div className="nameplate-footer">
                                <span>IEC 60947-2</span>
                                <span>GB 14048.2</span>
                                <span>50/60Hz</span>
                            </div>
                        </div>

                        {/* LOTO 挂牌区域 */}
                        {isLocked && (
                            <div className="loto-tag" onClick={handleToggleLOTO}>
                                <div className="tag-body">
                                    <span className="tag-title">禁止合闸</span>
                                    <span className="tag-sub">线路有人工作</span>
                                </div>
                            </div>
                        )}
                    </div>
                </div>

                {/* 底部 - 储能手柄和摇柄区域 */}
                <div className="panel-footer">
                    {/* 储能手柄 */}
                    <div className={`charge-section ${highlightAction === 'CHARGE' ? 'highlight' : ''}`}>
                        <div
                            className={`charge-handle ${isCharging ? 'charging' : ''} ${highlightAction === 'CHARGE' ? 'highlight' : ''}`}
                            onClick={handleCharge}
                        >
                            <div className="handle-grip" />
                            <div className="handle-shaft" />
                        </div>
                        <div className="charge-status">
                            <div className={`status-indicator ${isCharged ? 'charged' : 'discharged'} ${flashSuccess === 'charged' && isCharged ? 'flash-success' : ''}`}>
                                {isCharged ? 'Charged OK' : 'Discharged'}
                            </div>
                            {isCharging && (
                                <div className="charge-progress">
                                    <div
                                        className="progress-bar"
                                        style={{ width: `${chargeProgress}%` }}
                                    />
                                </div>
                            )}
                        </div>
                    </div>

                    {/* 摇柄操作区 - 使用规则预检查 */}
                    <div className="rack-section">
                        <div className="rack-label">抽架位置控制</div>
                        <div className="rack-buttons">
                            <button
                                className={`rack-btn ${isConnected ? 'active' : ''} ${highlightAction === 'RACK_IN' ? 'highlight' : ''}`}
                                onClick={() => handleRack('in')}
                                disabled={!validation.canRackIn.allowed}
                                title={validation.canRackIn.message}
                            >
                                摇入
                            </button>
                            <button
                                className={`rack-btn ${isTest ? 'active' : ''}`}
                                onClick={() => isDisconnected ? handleRack('in') : handleRack('out')}
                                disabled={isOn}
                            >
                                试验
                            </button>
                            <button
                                className={`rack-btn ${isDisconnected ? 'active' : ''} ${highlightAction === 'RACK_OUT' ? 'highlight' : ''}`}
                                onClick={() => handleRack('out')}
                                disabled={!validation.canRackOut.allowed}
                                title={validation.canRackOut.message}
                            >
                                摇出
                            </button>
                        </div>
                    </div>

                    {/* 锁定操作 - 使用规则预检查 */}
                    <div className="lock-section">
                        <button
                            className={`loto-btn ${isLocked ? 'locked' : ''} ${(highlightAction === 'LOTO_TAG_ON' || highlightAction === 'LOTO_TAG_OFF') ? 'highlight' : ''}`}
                            onClick={handleToggleLOTO}
                            disabled={!(isLocked ? validation.canRemoveLOTO.allowed : validation.canAttachLOTO.allowed)}
                            title={isLocked ? validation.canRemoveLOTO.message : validation.canAttachLOTO.message}
                        >
                            {isLocked ? '🔒 摘牌' : '🔓 挂牌'}
                        </button>
                        <div className="key-slot">
                            <div className={`key ${isLocked ? 'inserted' : ''}`} />
                            <span>钥匙联锁</span>
                        </div>
                    </div>
                </div>

                {/* 进入第一人称按钮 */}
                {onEnterFirstPerson && (
                    <div className="fp-entry-section">
                        <button
                            className="enter-fp-btn"
                            onClick={onEnterFirstPerson}
                        >
                            🎮 进入第一视角操作
                        </button>
                    </div>
                )}

                {/* 状态栏 */}
                <div className="status-bar">
                    <div className={`status-item ${isOn ? 'active' : ''}`}>
                        <div className={`led ${isOn ? 'red' : 'off'}`} />
                        <span>运行</span>
                    </div>
                    <div className={`status-item ${!isOn ? 'active' : ''}`}>
                        <div className={`led ${!isOn ? 'green' : 'off'}`} />
                        <span>分断</span>
                    </div>
                    <div className={`status-item ${isLocked ? 'active' : ''}`}>
                        <div className={`led ${isLocked ? 'yellow' : 'off'}`} />
                        <span>锁定</span>
                    </div>
                    <div className={`status-item ${!isConnected ? 'active' : ''}`}>
                        <div className={`led ${!isConnected ? 'blue' : 'off'}`} />
                        <span>已抽出</span>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default MasterpactPanel;
