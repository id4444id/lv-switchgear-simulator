import { getCabinetMechanismSpec } from 'lv-switchgear-sim-core';
import { runImmediateDeviceOperation } from '../../animation/deviceOperation';
import { devicePresentation } from '../../config/devicePresentation';
import React, { useState, useEffect, useRef } from 'react';
import { useBreakerValidator } from '../../hooks/useActionValidator';
import { buildDeviceView } from '../../config/deviceView';
import { getSimBridge } from '../../bridge/SimBridge';
import { MicrologicConsole } from './MicrologicConsole';
import { DeviceTrainingTools } from './DeviceTrainingTools';
import { DeviceHelpPanel } from './DeviceHelpPanel';
import type { BreakerState, Action, ActionResult, KeyState } from '../../types';
import './MasterpactPanel.css';
import './DemoHighlight.css';
interface MasterpactPanelProps {
    deviceId: string;
    state: BreakerState;
    label: string;
    rating?: string;
    cabinetType?: string; // 设备类型: main, tie, switch, ats, gen 等
    electricalData?: { I1: number; I2: number; I3: number };
    onAction: (action: Action) => ActionResult | void;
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
 * - 红色 Push OFF / 黑色 Push ON 按钮
 * - 储能手柄及状态指示
 * - 位置指示器 (Connected/Test/Disconnected)
 * - 机械复位按钮
 */
export const MasterpactPanel: React.FC<MasterpactPanelProps> = ({
    deviceId,
    state,
    label,
    cabinetType = 'main',
    onAction: submitAction,
    onClose,
    onEnterFirstPerson,
    highlightAction
}) => {
    const [operationFeedback, setOperationFeedback] = useState('');
    const onAction = (action: Action): ActionResult => {
        const result = runImmediateDeviceOperation(deviceId, action.type,
            () => submitAction(action) ?? { success: false, message: '动作已提交，但调用入口未返回确认结果' });
        setOperationFeedback(result.noChange ? '设备状态未变化，请核对当前指示' : result.success ? '动作已由内核确认' : result.message ?? '动作未完成');
        return result;
    };
    const isCharging = false;
    const chargeProgress = 0;
    const chargeTimer = useRef<ReturnType<typeof setInterval> | null>(null);
    const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const shakeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => {
        if (chargeTimer.current) clearInterval(chargeTimer.current);
        if (pressTimer.current) clearTimeout(pressTimer.current);
        if (shakeTimer.current) clearTimeout(shakeTimer.current);
        if (flashTimer.current) clearTimeout(flashTimer.current);
    }, []);

    const mechanism = getSimBridge().getCabinet(deviceId);
    const presentation = devicePresentation(deviceId);
    // 钥匙联锁：本设备关联的钥匙及当前位置（block 档钥匙未插入时合闸会被内核 KEY_INTERLOCK 拒绝）
    const linkedKeys: KeyState[] = Object.values(getSimBridge().getState().keys ?? {})
        .filter(k => k.linkedDevices.includes(deviceId));

    // 规则预检查 - 包含本地条件和规则引擎检查
    const validation = useBreakerValidator(deviceId, state);

    // 仅投影权威状态与内核许可；触头、保护指示和持续故障独立表达。
    const profile = getSimBridge().getDeviceProfile(deviceId);
    const mechanismSpec = getCabinetMechanismSpec(profile);
    const indicators = buildDeviceView({ kind: 'ACB_DRAWOUT', state,
        closeAllowed: validation.canClose.allowed, displayPower: mechanism.auxiliaryPower,
        battery: mechanism.battery, indicatorTest: mechanism.indicatorTest,
        faultActive: getSimBridge().getDeviceSymptoms(deviceId).length > 0,
        identity: profile ? { title: profile.title, teaching: profile.teaching } : undefined });
    const isOn = indicators.closed === true;
    const isConnected = indicators.pos === 'CONNECTED';
    const isTest = indicators.pos === 'TEST';
    const isDisconnected = indicators.pos === 'DISCONNECTED';
    const positionText = isConnected ? '连接位' : isTest ? '试验位' : '分离/退出位';
    const isLocked = indicators.tag_LOTO === 'ON';
    const isCharged = indicators.charged;
    const isTripped = indicators.resetRaised;

    // 按钮动画状态
    const [pressedButton, setPressedButton] = useState<string | null>(null);
    const [shakingButton, setShakingButton] = useState<string | null>(null);
    const [flashSuccess, setFlashSuccess] = useState<string | null>(null);

    // 上一次状态用于检测变化
    const prevStateRef = useRef<BreakerState | null>(null);

    // 检测状态变化并播放成功动画
    // 这些定时器只控制 UI 闪烁，统一登记并在卸载时清理，不参与任何设备状态提交。
    useEffect(() => {
        const flash = (name: string, ms: number) => {
            setFlashSuccess(name);
            if (flashTimer.current) clearTimeout(flashTimer.current);
            flashTimer.current = setTimeout(() => setFlashSuccess(null), ms);
        };
        const prevState = prevStateRef.current;
        if (prevState) {
            // 触点状态变化（setState 延后到微任务，避免渲染期同步级联）
            if (prevState.contact !== state.contact) {
                queueMicrotask(() => flash('contact', 600));
            }
            // 位置变化（延后到微任务）
            if (prevState.pos !== state.pos) {
                queueMicrotask(() => flash('position', 500));
            }
            // 储能完成（延后到微任务）
            if (prevState.charged === false && state.charged !== false) {
                queueMicrotask(() => flash('charged', 800));
            }
        }
        prevStateRef.current = state;
    }, [state]);

    // 快捷储能通过相同内核约束提交；细行程训练在柜前进行。
    const handleCharge = () => {
        if (!getSimBridge().checkActionAllowed({type:'CHARGE',deviceId}).allowed) return;
        onAction({type:'CHARGE',deviceId});
    };

    /**
     * 按钮按下/回弹反馈。
     * 只影响外观：设备动作在点击当拍提交，150ms 定时器仅负责清除 pressed 状态，
     * 这样暂停、切柜、退出时不存在“延迟回调向新会话提交”的窗口。
     */
    const flashPressed = (name: string) => {
        setPressedButton(name);
        if (pressTimer.current) clearTimeout(pressTimer.current);
        pressTimer.current = setTimeout(() => setPressedButton(null), 150);
    };

    // 规则拒绝时的抖动反馈（纯 UI）
    const shakeButton = (name: string) => {
        setShakingButton(name);
        if (shakeTimer.current) clearTimeout(shakeTimer.current);
        shakeTimer.current = setTimeout(() => setShakingButton(null), 400);
    };

    // 合闸操作 - 按下即提交，回弹动画独立
    const handleClose = () => {
        if (!validation.canClose.allowed) {
            shakeButton('close');
            return;
        }
        flashPressed('close');
        onAction({ type: 'CLOSE', deviceId });
    };

    // 分闸操作 - 按下即提交，回弹动画独立
    const handleOpen = () => {
        if (!validation.canOpen.allowed) {
            shakeButton('open');
            return;
        }
        flashPressed('open');
        onAction({ type: 'OPEN', deviceId });
    };

    // 固定式旋转开关（无摇出/储能）：同样点击当拍提交，仅保留外观反馈
    const handleSwitch = (next: 'on' | 'off') => {
        flashPressed(next === 'on' ? 'close' : 'open');
        onAction({ type: next === 'on' ? 'SWITCH_ON' : 'SWITCH_OFF', deviceId });
    };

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

    if (cabinetType === 'switch') {
        const actionType = isOn ? 'SWITCH_OFF' : 'SWITCH_ON';
        const allowed = getSimBridge().checkActionAllowed({ type: actionType, deviceId });
        return <div className="rotary-panel">
            <header><div><strong>{deviceId}</strong><p>{label}</p></div><button aria-label="关闭设备面板" onClick={onClose}>×</button></header>
            <p className="workspace-note">固定式旋转开关 · 教学模型</p>
            <div className={`rotary-state ${isOn ? 'on' : 'off'}`}>{isOn ? 'I · 闭合' : 'O · 断开'}</div>
            <p>安装方式：固定式</p>
            {operationFeedback && <p role="status">{operationFeedback}</p>}
            <button className="sim-btn info" disabled={!allowed.allowed} onClick={() => onAction({ type: actionType, deviceId })}>{isOn ? '断开开关' : '闭合开关'}</button>
            {!allowed.allowed && <p className="workspace-note" role="status">{allowed.message}</p>}
            <details className="device-documentation"><summary>操作说明与配置依据</summary><DeviceHelpPanel deviceId={deviceId} /></details>
        </div>;
    }

    return (
        <div className="masterpact-overlay" onClick={onClose}>
            <div className="masterpact-panel" onClick={e => e.stopPropagation()}>
                {/* 顶部标题栏 */}
                <div className="panel-header">
                    <div className="header-left">
                        <span className="schneider-logo">{presentation.brandLabel}</span>
                        <span className="device-id">{deviceId}</span>
                    </div>
                    <div className="header-center">
                        <span className="device-label">{label}</span>
                    </div>
                    <button className="close-btn" aria-label="关闭设备面板" onClick={onClose}>×</button>
                </div>

                <div className="orbit-device-summary">
                    <div><span>主触头</span><strong className={isOn ? 'closed' : 'open'}>{isOn ? '合闸 I' : indicators.closed === false ? '分闸 O' : '未知'}</strong></div>
                    <div><span>抽架位置</span><strong>{positionText}</strong></div>
                    <div><span>合闸弹簧</span><strong>{isCharged ? '已储能' : '未储能'}</strong></div>
                    <div><span>保护指示</span><strong>{indicators.protection ? '动作' : '正常'}</strong></div>
                </div>

                {operationFeedback && <p role="status" className="console-note">{operationFeedback}</p>}
                {/* 主面板区域 */}
                <div className="panel-body">
                    {/* 左侧 - MicroLogic 控制单元 */}
                    <div className="micrologic-section">
                        <button className="console-door-action" disabled={getSimBridge().isPaused()} onClick={() => getSimBridge().cabinetControl(deviceId, mechanism.door ? 'DOOR_CLOSE' : 'DOOR_OPEN')}>{mechanism.door ? '收拢教学柜门' : '展开教学柜门'}</button>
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
                        <p className="console-note" data-testid="device-protection-status">保护指示：{indicators.protection ? '保留' : '正常'}；本设备持续故障：{indicators.faultActive === null ? '未知' : indicators.faultActive ? '存在' : '无活动记录'}</p>



                        {linkedKeys.length > 0 && (
                            <div className={`key-interlock-area ${highlightAction === 'KEY_INSERT' || highlightAction === 'KEY_REMOVE' ? 'highlight' : ''}`} style={{ marginTop: 8, fontSize: 11 }}>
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
                                            {inserted && !isOn && mechanism.keyStage === 'idle' && <button className="key-btn" onClick={() => getSimBridge().cabinetControl(deviceId,'KEY_RELEASE',{keyId:k.keyId})}>转至拔出位</button>}
                                            {atOperator && mechanism.keyStage === 'idle' && <button className="key-btn" onClick={() => getSimBridge().cabinetControl(deviceId,'KEY_ALIGN',{keyId:k.keyId})}>钥匙对位</button>}
                                            {inserted && (
                                                <button
                                                    className="key-btn"
                                                    style={{ fontSize: 10, padding: '2px 6px', cursor: isOn ? 'not-allowed' : 'pointer' }}
                                                    title={isOn ? '合闸状态下不能拔出钥匙' : '拔出钥匙'}
                                                    disabled={isOn || !getSimBridge().checkActionAllowed({type:'KEY_REMOVE',deviceId,payload:{keyId:k.keyId}}).allowed}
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

                    </div>

                    <details className="device-diagnostics-section"><summary>Micrologic 仪表与电池</summary><MicrologicConsole deviceId={deviceId} /></details>
                    <details className="device-diagnostics-section"><summary>设备检查与动作复盘</summary><DeviceTrainingTools deviceId={deviceId} /></details>

                    {/* 中央 - 断路器本体 */}
                    <div className="breaker-section">
                        {/* 操作按钮 - 根据设备类型显示不同界面 */}
                        <div className="control-buttons">
                            {cabinetType === 'switch' ? (
                                /* 旋转开关界面 */
                                <>
                                    <button
                                        className={`push-btn off-btn ${isOn ? '' : 'active'} ${highlightAction === 'SWITCH_OFF' ? 'highlight' : ''} ${pressedButton === 'open' ? 'pressed' : ''}`}
                                        onClick={() => handleSwitch('off')}
                                        disabled={!isOn}
                                    >
                                        <span className="btn-icon">○</span>
                                        <span className="btn-label">OFF</span>
                                    </button>
                                    <button
                                        className={`push-btn on-btn ${isOn ? 'active' : ''} ${highlightAction === 'SWITCH_ON' ? 'highlight' : ''} ${pressedButton === 'close' ? 'pressed' : ''}`}
                                        onClick={() => handleSwitch('on')}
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
                                    <div className={`contact-status ${isOn ? 'on' : indicators.closed === false ? 'off' : 'unknown'} ${flashSuccess === 'contact' ? 'flash-success' : ''}`}>
                                        {indicators.contactMark}
                                    </div>
                                    <span className="contact-label">{indicators.contactText}</span>
                                </div>
                                <div className="schneider-brand">
                                    <span>{presentation.brandLabel}</span>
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
                                <div className={`contact-led ${indicators.positionContacts?.CE ? 'active' : ''}`} title="CE:Connected">
                                    CE
                                </div>
                                <div className={`contact-led ${indicators.positionContacts?.CT ? 'active' : ''}`} title="CT:Test">
                                    CT
                                </div>
                                <div className={`contact-led ${indicators.positionContacts?.CD ? 'active' : ''}`} title="CD:Disconnected">
                                    CD
                                </div>
                            </div>
                        </div>

                        {/* 接入状态 */}
                        <div className="engagement-status">
                            <div className={`engage-item ${indicators.primaryEngaged === true ? 'engaged' : ''}`}>
                                <span className="engage-label">一次:</span>
                                <span className="engage-value">{indicators.primaryEngaged === null ? '未知' : indicators.primaryEngaged ? '接入' : '断开'}</span>
                            </div>
                            <div className={`engage-item ${indicators.secondaryEngaged === true ? 'engaged' : ''}`}>
                                <span className="engage-label">二次:</span>
                                <span className="engage-value">{indicators.secondaryEngaged === null ? '未知' : indicators.secondaryEngaged ? '接入' : '断开'}</span>
                            </div>
                        </div>
                    </div>

                    {/* 右侧 - 技术铭牌 */}
                    <div className="nameplate-section">
                        <details className="nameplate"><summary>{presentation.nameplateLabel} · {presentation.model}</summary>
                            <div className="nameplate-header"><span>{presentation.family}</span><span>{presentation.model}</span></div>
                            <div className="nameplate-body">{presentation.specs.map(([label,value]) => <div className="spec-row" key={label}><span className="spec-label">{label}</span><span className="spec-value">{value}</span></div>)}</div>
                            <p>{presentation.identityLabel}。{presentation.source}</p>
                            {presentation.fields.filter(field => ['Ui', 'Uimp', 'In', 'Icu', 'Ics', 'Icw'].includes(field.key)).map(field => <p key={field.key}>{field.label}：{field.sourceLabel} · {field.statusLabel}；{field.conditions.join('；')}</p>)}
                            <p className="console-note">{presentation.source}</p>
                            <div className="nameplate-footer">{presentation.footer}</div>
                        </details>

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
                        <button
                            aria-label="手动储能"
                            type="button"
                            className={`charge-handle ${isCharging ? 'charging' : ''} ${highlightAction === 'CHARGE' ? 'highlight' : ''}`}
                            onClick={handleCharge}
                        >
                            <div className="handle-grip" />
                            <div className="handle-shaft" />
                        </button>
                        <div className="charge-status">
                            <div className={`status-indicator ${isCharged ? 'charged' : 'discharged'} ${flashSuccess === 'charged' && isCharged ? 'flash-success' : ''}`}>
                                {indicators.spring.split('\n').join(' · ')}
                            </div>
                            {isCharging && (
                                <div className="charge-progress">
                                    <div
                                        className="progress-bar"
                                        style={{ width: `${chargeProgress}%` }}
                                    />
                                </div>
                            )}
                            <p className="console-note" style={{ margin: 0, maxWidth: 132 }}>教学简化：当前 {mechanismSpec.chargeStrokes} 次完整往复，实机行程次数待匹配确认</p>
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

                <details className="device-documentation"><summary>部件说明与资料依据</summary><DeviceHelpPanel deviceId={deviceId} /></details>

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
