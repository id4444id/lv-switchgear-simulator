import { runImmediateDeviceOperation } from '../../animation/deviceOperation';
/**
 * 柜体内部详细 3D 场景
 * 仅在第一人称模式下渲染，包含完整的操作界面
 */

import type { RefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import { resolveCabinetMotion } from '../../config/cabinetMotion';
import { Suspense, useState, useRef } from 'react';
import { Html } from '@react-three/drei';
import type { BreakerState, Action, ActionResult } from '../../types';
import { BreakerControls3DOrchestrated } from './BreakerControls3DOrchestrated';
import { RackingMechanism3D } from './RackingMechanism3D';
import { getSimBridge } from '../../bridge';
import { breakerIndicators } from '../../hooks/breakerIndicators';
import { getBusForCabinet } from '../../config';
import { DeviceHelpPanel } from '../devices/DeviceHelpPanel';
import { MicrologicConsole } from '../devices/MicrologicConsole';
import { DeviceTrainingTools } from '../devices/DeviceTrainingTools';
import { CabinetActions3D } from './CabinetActions3D';
import { useCabinetState } from '../../hooks/useCabinetState';
import type { CabinetGesture } from '../../hooks/cabinetGesture';



interface CabinetInterior3DProps {
    deviceId: string;
    state: BreakerState;
    label: string;
    position: [number, number, number];
    rotationY?: number;
    consoleTarget: RefObject<HTMLElement>;
    onAction: (action: Action) => ActionResult | void;
}

export function CabinetInterior3D({
    deviceId,
    state,
    label,
    position,
    rotationY = 0,
    consoleTarget,
    onAction,
}: CabinetInterior3DProps) {
    const motion = resolveCabinetMotion(getSimBridge().getDeviceProfile(deviceId));
    const bodyDepth = useRef(motion.bodyDepth[state.pos]);
    const bodyTargetRef = useRef(motion.bodyDepth[state.pos]);
    useFrame((_, delta) => { if (getSimBridge().isPaused()) return; bodyDepth.current += (bodyTargetRef.current - bodyDepth.current) * Math.min(1, delta * 6); });
    const gesture = useCabinetState(deviceId);
    const [message, setMessage] = useState('');
    const bridge = getSimBridge();
    const paused = bridge.isPaused();
    const rackInserted = gesture.racking.toolMotion !== 'STORED';
    const toolOwner = Object.entries(bridge.getState().cabinets ?? {}).find(([id, cabinet]) => id !== deviceId && cabinet.racking.toolMotion !== 'STORED')?.[0] ?? null;
    const toolText = toolOwner ? `在 ${toolOwner}` : gesture.racking.toolMotion === 'STORED' ? '收管架' : '本机';
    const toolStateClass = toolOwner ? 'away' : gesture.racking.toolMotion === 'STORED' ? 'stored' : 'inserted';
    const keys = Object.values(bridge.getState().keys ?? {}).filter(key => key.linkedDevices.includes(deviceId));
    const activeKey = keys.find(key => key.keyId === gesture.keyId) ?? keys[0];
    const lotoRecord = bridge.getState().lotoRecords?.[deviceId];
    const tripHistory = bridge.getCoreHistory(deviceId)
        .filter(entry => entry.result === 'ALLOWED' && entry.action.type === 'BREAKER_TRIP')
        .slice(-5).reverse();
    const keyStatus = activeKey?.location === deviceId ? (gesture.keyStage === 'release' ? '拔出位' : '已插入') : activeKey?.location === 'OPERATOR' ? (gesture.keyStage === 'seated' ? '对位' : '随身') : '未插入';
    const drawerText = state.pos === 'CONNECTED' ? '连接位（工作位）' : state.pos === 'TEST' ? '试验位' : '分离/退出位';
    const keyStateClass = activeKey?.location === deviceId ? (gesture.keyStage === 'release' ? 'release' : 'inserted') : 'away';
    const drawerStateClass = state.pos === 'CONNECTED' ? 'connected' : state.pos === 'TEST' ? 'test' : 'disconnected';
    const update = (next: CabinetGesture) => {
        const current = bridge.getCabinet(deviceId);
        const operation = next.door !== current.door ? next.door ? 'DOOR_OPEN' : 'DOOR_CLOSE'
            : next.keyId !== current.keyId ? 'KEY_SELECT'
            : next.keyStage !== current.keyStage ? next.keyStage === 'seated' ? 'KEY_ALIGN' : next.keyStage === 'release' ? 'KEY_RELEASE' : 'KEY_CANCEL'
            : next.lockPrepared ? 'LOCK_PREPARE' : 'CANCEL';
        const result = runImmediateDeviceOperation(deviceId, operation, () => bridge.cabinetControl(deviceId, operation, next.keyId.trim() ? { keyId: next.keyId } : {}));
        if (!result.success) setMessage(result.message ?? '手势未被接受');
    };
    const act = (action: Action): ActionResult => {
        const g = bridge.getCabinet(deviceId);
        if (paused || !g.door || (rackInserted && ['CLOSE', 'CHARGE', 'KEY_INSERT', 'KEY_REMOVE', 'LOTO_TAG_ON', 'LOTO_TAG_OFF'].includes(action.type))) {
            const message = paused ? '会话已暂停' : !g.door ? '请先展开教学柜门' : '请先取出摇柄';
            setMessage(message); return { success: false, blocked: true, message };
        }
        const result = runImmediateDeviceOperation(deviceId, action.type, () => onAction(action) ?? { success: false, message: '设备动作未返回确认结果' });
        const after = bridge.getState().breakers[deviceId];
        const view = after ? breakerIndicators(after, bridge.checkActionAllowed({ type: 'CLOSE', deviceId }).allowed) : null;
        const detail: Partial<Record<Action['type'], string>> = {
            OPEN: `分闸后主触头为 OFF；弹簧${view?.charged ? '仍已储能' : '未储能'}。`,
            CLOSE: `主触头已合闸；弹簧${view?.charged ? '已再储能' : '已释能'}。`,
            CHARGE: `弹簧已储能；${view?.ready ? '当前教学配置允许合闸' : '仍需检查合闸条件'}。`,
            RESET_TRIP: `机械复位完成；保护指示${view?.protection ? '仍保留' : '正常'}，触头保持分闸。`,
            RESET_PROTECTION: '仅复位保护指示；机械脱扣、触头和故障状态不由此动作改变。',
            RACK_IN: `到达${view?.position}；一次${after?.engagement?.primary_clusters === 'ENGAGED' ? '接入' : '断开'}，二次${after?.engagement?.secondary_control === 'ENGAGED' ? '接入' : '断开'}。`,
            RACK_OUT: `到达${view?.position}；一次${after?.engagement?.primary_clusters === 'ENGAGED' ? '接入' : '断开'}，二次${after?.engagement?.secondary_control === 'ENGAGED' ? '接入' : '断开'}。`,
        };
        setMessage(result.noChange ? '设备状态未变化，请核对当前指示。' : result.success ? detail[action.type] || '动作已由内核确认' : result.message || '动作未完成，请检查当前条件');
        return result;
    };
    const pump = (action: 'pull' | 'return' | 'cancel', amount = 1) => {
        const operation = action === 'pull' ? 'CHARGE_PULL' : action === 'return' ? 'CHARGE_RETURN' : 'CHARGE_CANCEL';
        const result = runImmediateDeviceOperation(deviceId, operation, () => bridge.cabinetControl(deviceId, operation, { amount }));
        if (!result.success) setMessage(result.message || '储能手势未被接受');
    };
    const closeCheck = bridge.checkActionAllowed({ type: 'CLOSE', deviceId });
    // 就绪读取统一命令预检；柜门展开和暂停仅控制交互，不另造一套设备就绪规则。
    const indicators = breakerIndicators(state, closeCheck.allowed);
    const canOperate = state.contact !== 'CLOSED' && !paused && gesture.door && !gesture.pulled;

    return (
        <group position={position} rotation={[0, rotationY, 0]}>
            {/* 柜体内部背景 */}
            <mesh position={[0, 1, -0.3]}>
                <boxGeometry args={[1.2, 2.2, 0.02]} />
                <meshStandardMaterial color="#1e293b" />
            </mesh>

            {/* 柜体侧壁 */}
            <mesh position={[-0.6, 1, 0]} rotation={[0, Math.PI / 2, 0]}>
                <boxGeometry args={[0.6, 2.2, 0.02]} />
                <meshStandardMaterial color="#334155" />
            </mesh>
            <mesh position={[0.6, 1, 0]} rotation={[0, Math.PI / 2, 0]}>
                <boxGeometry args={[0.6, 2.2, 0.02]} />
                <meshStandardMaterial color="#334155" />
            </mesh>

            {/* 顶部标识条 */}
            <mesh position={[0, 2.05, 0]}>
                <boxGeometry args={[1.2, 0.08, 0.02]} />
                <meshStandardMaterial color="#1e3a5f" />
            </mesh>

            <Html portal={consoleTarget} wrapperClass="cabinet-dom-section console-status" calculatePosition={() => [0, 0]}>
                <section className="cabinet-status-panel" aria-label="设备运行参数">
                    <div className="cabinet-identity"><strong>{deviceId}</strong><span>{label}</span></div>
                    <p className="console-note">教学抽出式断路器 · 状态来自仿真内核</p>
                    <div className="cabinet-live-status" data-key-status={keyStatus} data-drawer-state={state.pos}>
                        <span className="cabinet-live-item"><span className="cabinet-live-label">钥匙</span><strong className={`live-key ${keyStateClass}`}>{keyStatus}</strong></span>
                        <span className="cabinet-live-sep" aria-hidden="true" />
                        <span className="cabinet-live-item"><span className="cabinet-live-label">抽架</span><strong className={`live-drawer ${drawerStateClass}`}>{drawerText}</strong></span>
                        <span className="cabinet-live-sep" aria-hidden="true" />
                        <span className="cabinet-live-item"><span className="cabinet-live-label">摇柄</span><strong className={`live-tool ${toolStateClass}`} data-tool-owner={toolOwner ?? ''}>{toolText}</strong></span>
                    </div>
                    <div className="cabinet-ownership" aria-label="钥匙与挂牌归属">
                        <div className="cabinet-ownership-block">
                            <strong>钥匙归属</strong>
                            {keys.length ? keys.map(key => <div key={key.keyId} className={`cabinet-key-row ${activeKey?.keyId === key.keyId ? 'active' : ''}`}
                                data-key-id={key.keyId} data-key-location={key.location}>
                                <span>{key.keyId}</span>
                                <span>{key.location === deviceId ? '在本机锁芯' : key.location === 'OPERATOR' ? '在操作人' : `在 ${key.location}`}</span>
                            </div>) : <p className="console-note">本机无联锁钥匙</p>}
                        </div>
                        <div className="cabinet-ownership-block">
                            <strong>挂牌归属</strong>
                            {state.tag_LOTO === 'ON'
                                ? <div data-loto-work={lotoRecord?.workId ?? ''}>
                                    <div className="cabinet-key-row"><span>作业号</span><span>{lotoRecord?.workId ?? '课程预置挂牌'}</span></div>
                                    <div className="cabinet-key-row"><span>责任角色</span><span>{lotoRecord?.ownerRole ?? '课程预置'}</span></div>
                                    <div className="cabinet-key-row"><span>原因</span><span>{lotoRecord?.reason ?? '倒闸教学作业'}</span></div>
                                </div>
                                : <p className="console-note">未挂牌；挂牌后禁止摇入/合闸</p>}
                        </div>
                    </div>
                    {!gesture.door && <button className="console-door-action" disabled={paused} onClick={() => update({ ...gesture, door: true })}>展开教学柜门，开始操作</button>}
                    <h3 className="cabinet-param-title">本体与机械</h3>
                    <dl className="cabinet-parameter-grid">
                        <div><dt>主触头</dt><dd>{state.contact === 'CLOSED' ? '合闸 I' : '分闸 O'}</dd></div>
                        <div><dt>抽架位置</dt><dd>{drawerText}</dd></div>
                        <div><dt>合闸弹簧</dt><dd>{state.spring_energy === 'CHARGED' || state.charged === true ? '已储能' : '未储能'}</dd></div>
                        <div><dt>机械脱扣</dt><dd>{state.trip_state === 'TRIPPED' ? '待复位' : '未脱扣'}</dd></div>
                        <div><dt>保护指示</dt><dd>{indicators.protection ? '脱扣指示保留' : '正常'}</dd></div>
                        <div><dt>合闸就绪</dt><dd title="教学口径">{indicators.ready ? '就绪' : '未就绪'}</dd></div>
                    </dl>
                    <div className="cabinet-position-contacts" aria-label="位置触点 CE CT CD">
                        <span className="cabinet-contact-title">位置触点</span>
                        {(['CE', 'CT', 'CD'] as const).map(contact => <span key={contact} className={indicators.positionContacts?.[contact] ? 'on' : ''}>{contact}</span>)}
                    </div>
                    {!indicators.ready && indicators.readinessKnown && <div className="cabinet-ready-reasons" role="status" aria-label="合闸未就绪原因">
                        <strong>未就绪原因</strong>
                        <ul>{(indicators.readyReasons.length ? indicators.readyReasons : ['联锁或课程条件未满足']).slice(0, 5).map(reason => <li key={reason}>{reason}</li>)}</ul>
                    </div>}
                    <h3 className="cabinet-param-title">回路与电源</h3>
                    <dl className="cabinet-parameter-grid">
                        <div><dt>一次回路</dt><dd>{state.engagement?.primary_clusters === 'ENGAGED' ? '接入' : '断开'}</dd></div>
                        <div><dt>二次回路</dt><dd>{state.engagement?.secondary_control === 'ENGAGED' ? '接入' : '断开'}</dd></div>
                        <div><dt>位置触点</dt><dd>{Object.entries(state.position_contacts ?? {}).filter(([, value]) => value).map(([name]) => name).join(' / ') || '无有效触点'}</dd></div>
                        <div><dt>复位按钮</dt><dd>{indicators.resetRaised ? '弹出' : '按入'}</dd></div>
                        <div><dt>所属母线</dt><dd>{getBusForCabinet(deviceId)}</dd></div>
                        <div><dt>母线电源</dt><dd>{bridge.getState().nodes[getBusForCabinet(deviceId)]?.energized ? bridge.getState().nodes[getBusForCabinet(deviceId)]?.source : '失电'}</dd></div>
                    </dl>
                    <div className="cabinet-trip-history" aria-label="脱扣历史">
                        <div className="cabinet-trip-head"><strong>脱扣历史</strong><span>最近 {tripHistory.length} 次 · 原因未分类</span></div>
                        {tripHistory.length ? <ol>{tripHistory.map((entry, index) => <li key={`${entry.simTimeMs ?? entry.timestamp}-${index}`}>
                            <span>仿真 {(((entry.simTimeMs ?? 0) / 1000).toFixed(1))}s</span>
                            <span>{'source' in entry.action && entry.action.source === 'PROTECTION' ? '保护脱扣' : '脱扣动作'}</span>
                            <span>{state.trip_state === 'TRIPPED' ? '待机械复位' : '机械已复位'}</span>
                        </li>)}</ol> : <p className="console-note">本会话无脱扣记录</p>}
                        <p className="console-note">机械复位/保护复位不删除历史；教学内核未分类脱扣原因，不伪造 Ir/Isd/Ii。</p>
                    </div>
                    <p className="console-condition">合闸条件：{paused ? '会话暂停' : rackInserted ? '请先取出摇柄' : state.contact === 'CLOSED' ? '主触头已合闸，无需重复合闸' : !gesture.door ? '请先展开教学柜门' : closeCheck.allowed ? '当前允许合闸' : closeCheck.message || '当前不满足条件'}</p>
                    <div className="console-main-actions"><button onClick={() => act({ type: 'OPEN', deviceId })} disabled={paused || !gesture.door}>分闸 O</button><button onClick={() => act({ type: 'CLOSE', deviceId })} disabled={paused || !gesture.door || rackInserted}>合闸 I</button>
                    <button onClick={() => act({ type: 'RESET_TRIP', deviceId })} disabled={paused || !gesture.door || state.trip_state !== 'TRIPPED'}>机械复位</button>
                    <button onClick={() => act({ type: 'RESET_PROTECTION', deviceId })} disabled={paused || !gesture.door || !indicators.protection}>保护指示复位</button></div>
                    <details><summary>Micrologic 仪表与电池</summary><MicrologicConsole deviceId={deviceId} /></details>
                    <details><summary>检查、故障演练与动作复盘</summary><DeviceTrainingTools deviceId={deviceId} /></details>
                    <details className="photo-reference"><summary>现场照片对照</summary><a href="/reference/masterpact-mt32-h1.jpg" target="_blank" rel="noreferrer"><img src="/reference/masterpact-mt32-h1.jpg" alt="本地 MT32 H1 断路器实物照片：Micrologic、分合按钮、状态窗与底部抽架" /></a><p className="console-note">外观依据本地刀闸.jpg；照片瞬时读数不作为当前值。点击查看原图。</p></details>
                    <details><summary>设备说明与参数依据</summary><DeviceHelpPanel deviceId={deviceId} /></details>
                    <p className="console-note">储能与合闸就绪分别显示。机械复位不清除保护指示或持续故障，保护指示复位也不清空历史记录。</p><p className="console-note">电流、电压未接入现场测量。教学示意读数见“监测”，不作为现场参数。</p>
                </section>
            </Html>

            {/* 断路器控制区 - 使用 Orchestrator 版本 */}
            <Suspense fallback={null}>
                <BreakerControls3DOrchestrated
                    state={state}
                    deviceId={deviceId}
                    readyToClose={indicators.ready}
                    bodyDepth={bodyDepth}
                    onAction={act}
                    manualCharge={{ pulled: gesture.pulled, progress: gesture.pullProgress, onPull: (amount = 1) => pump('pull', amount), onReturn: () => pump('return'), onCancel: () => pump('cancel') }}
                />
            </Suspense>

            <CabinetActions3D bodyDepth={bodyDepth} consoleTarget={consoleTarget} lotoRecord={bridge.getState().lotoRecords?.[deviceId]} deviceId={deviceId} state={state} keys={keys} gesture={gesture} paused={paused} rackInserted={rackInserted} message={message} update={update} pump={pump} act={act} />

            {/* 摇柄机构区 */}
            <Suspense fallback={null}>
                <RackingMechanism3D
                    key={deviceId}
                    deviceId={deviceId}
                    position={state.pos}
                    bodyTargetRef={bodyTargetRef}
                    canOperate={canOperate}
                    consoleTarget={consoleTarget}
                />
            </Suspense>

            {/* 环境光照 */}
            <pointLight position={[0, 1.3, 1.6]} intensity={3} color="#fff5e5" />

        </group>
    );
}

export default CabinetInterior3D;
