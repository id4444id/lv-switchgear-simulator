import { getCabinetMechanismSpec } from 'lv-switchgear-sim-core';
import { useRef, useState, type RefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { KEY_MOTION, resolveCabinetMotion } from '../../config/cabinetMotion';
import { getSimBridge } from '../../bridge';
import { LotoAssembly3D } from './LotoAssembly3D';
import { Html } from '@react-three/drei';
import type { Action, ActionResult, BreakerState } from '../../types';
import type { KeyState } from '../../types';

import { keyAngleForMode, type CabinetGesture } from '../../hooks/cabinetGesture';
interface Props {
    bodyDepth: RefObject<number>;
    consoleTarget: RefObject<HTMLElement>;
    lotoRecord?: { workId: string; ownerRole: string };
    deviceId: string; state: BreakerState; keys: KeyState[]; gesture: CabinetGesture;
    paused: boolean; rackInserted: boolean; message: string;
    update: (next: CabinetGesture) => void;
    pump: (action: 'pull' | 'return') => void;
    act: (action: Action) => ActionResult;
}
/** 局部手势是教学演练状态；最终设备动作仍交给内核验证。 */
export function CabinetActions3D({ deviceId, state, keys, gesture: g, paused, rackInserted, message, update, pump, act, lotoRecord, consoleTarget, bodyDepth }: Props) {
    const bridge = getSimBridge();
    const profile = bridge.getDeviceProfile(deviceId);
    const spec = getCabinetMechanismSpec(profile);
    const motion = resolveCabinetMotion(profile);
    const [workId, setWorkId] = useState(`WORK_${deviceId}`);
    const [ownerRole, setOwnerRole] = useState('TRAINEE');
    const canLoto = bridge.getDeviceProfile(deviceId)?.capabilities.loto === true;
    const doorMesh = useRef<THREE.Group>(null);
    const key = keys.find(key => key.keyId === g.keyId) ?? keys[0];
    const inserted = key?.location === deviceId;
    const attached = useRef<THREE.Group>(null);
    const lastDepth = useRef(0);
    const keyMesh = useRef<THREE.Group>(null);
    const slotBlade = useRef<THREE.Mesh>(null);
    const mode = inserted ? (g.keyStage === 'release' ? 'release' : 'enabled') : key?.location === 'OPERATOR' && g.keyStage === 'seated' ? 'seated' : 'tray';
    const lastMode = useRef(mode);
    const path = useRef<THREE.Vector3[]>([]);
    const [moving, setMoving] = useState(false);
    const visibleKey = inserted || key?.location === 'OPERATOR';
    const keyText = inserted ? (g.keyStage === 'release' ? '拔出位' : '已插入') : key?.location === 'OPERATOR' ? (g.keyStage === 'seated' ? '对位' : '随身') : '未插入';
    const drawerText = state.pos === 'CONNECTED' ? '连接位' : state.pos === 'TEST' ? '试验位' : '分离/退出位';
    const keyStateClass = inserted ? (g.keyStage === 'release' ? 'release' : 'inserted') : 'away';
    const drawerStateClass = state.pos === 'CONNECTED' ? 'connected' : state.pos === 'TEST' ? 'test' : 'disconnected';
    const end = mode === 'tray' ? KEY_MOTION.tray : mode === 'seated' ? KEY_MOTION.seated : KEY_MOTION.slot;
    const [initialPose] = useState(() => ({ point: end, angle: keyAngleForMode(mode, motion.keyTurnRadians) }));
    useFrame((_, delta) => {
        const depth = bodyDepth.current;
        if (doorMesh.current && !paused) doorMesh.current.rotation.y += ((g.door ? -Math.PI * .72 : 0) - doorMesh.current.rotation.y) * Math.min(1, delta * 6);
        if (attached.current) attached.current.position.z = depth;
        const mesh = keyMesh.current;
        if (!mesh || paused) return;
        if (mode !== 'tray' && path.current.length === 0) mesh.position.z += depth - lastDepth.current;
        lastDepth.current = depth;
        const targetAngle = keyAngleForMode(mode, motion.keyTurnRadians);
        if (slotBlade.current) slotBlade.current.rotation.z += (targetAngle - slotBlade.current.rotation.z) * Math.min(1, delta * 8);
        if (lastMode.current !== mode) {
            const translate = lastMode.current === 'tray' || mode === 'tray' || mode === 'seated';
            path.current = translate ? [new THREE.Vector3(...KEY_MOTION.approach).add(new THREE.Vector3(0, 0, depth)), new THREE.Vector3(...end).add(new THREE.Vector3(0, 0, mode === 'tray' ? 0 : depth))] : [new THREE.Vector3(...end).add(new THREE.Vector3(0, 0, depth))];
            lastMode.current = mode; setMoving(true);
        }
        const waypoint = path.current[0];
        if (waypoint) {
            const step = KEY_MOTION.speed * delta;
            const gap = mesh.position.distanceTo(waypoint);
            if (gap <= step) { mesh.position.copy(waypoint); path.current.shift(); }
            else mesh.position.lerp(waypoint, step / gap);
        }
        mesh.rotation.z += (targetAngle - mesh.rotation.z) * Math.min(1, delta * 8);
        if (moving && path.current.length === 0 && Math.abs(mesh.rotation.z - targetAngle) < .003) setMoving(false);
    });
    const keyAction = (type: 'KEY_INSERT' | 'KEY_REMOVE') => {
        if (!key) return;
        const result = act({ type, deviceId, payload: { keyId: key.keyId } });
        if (result.success) update({ ...g, keyStage: 'idle' });
    };
    const charged = state.spring_energy !== undefined ? state.spring_energy === 'CHARGED' : state.charged === true;
    const locked = state.tag_LOTO === 'ON';
    const lockedOut = paused || !g.door || moving || rackInserted;
    return <group>
        <group ref={doorMesh} position={[-0.6, 1.05, -0.08]}>
            <mesh position={[0.6, 0, 0]} onClick={() => !paused && !rackInserted && !g.pulled && update({ ...g, door: !g.door, keyStage: 'idle', lockPrepared: false })}>
                <boxGeometry args={[1.2, 2.0, .025]} /><meshStandardMaterial color="#49627b" transparent opacity={g.door ? .7 : .18} />
            </mesh>
        </group>
        <group ref={attached}>
        <group position={KEY_MOTION.slot}>
            <group rotation={[0, 0, motion.keyTurnRadians]}><mesh position={[0, -.056, .024]}><boxGeometry args={[.004, .026, .004]} /><meshBasicMaterial color="#eee4c8" /></mesh></group>
            <mesh position={[0, -.056, .024]}><boxGeometry args={[.004, .026, .004]} /><meshBasicMaterial color="#eee4c8" /></mesh>
            <mesh rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[.037, .037, .026, 24]} /><meshStandardMaterial color="#88959b" metalness={.65} roughness={.3} /></mesh>
            <mesh ref={slotBlade} position={[0, 0, .015]}><boxGeometry args={[.008, .033, .005]} /><meshStandardMaterial color="#13191c" /></mesh>
        </group>
        </group>
        <Html position={[-.215, 1.62, .38]} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
            <div className="cabinet-key-status" data-key-status={keyText} data-drawer-state={state.pos}>
                <span className={`cabinet-key-status-key ${keyStateClass}`}>钥匙 {keyText}</span>
                <span className="cabinet-key-status-sep">·</span>
                <span className={`cabinet-key-status-drawer ${drawerStateClass}`}>抽架 {drawerText}</span>
            </div>
        </Html>
        <LotoAssembly3D deviceId={deviceId} prepared={g.lockPrepared} bodyDepth={bodyDepth} />
        <mesh position={[-.68, .52, .3]}><boxGeometry args={[.22, .025, .26]} /><meshStandardMaterial color="#263d50" /></mesh>
        <group ref={keyMesh} position={initialPose.point} rotation={[0, 0, initialPose.angle]} visible={visibleKey}>
            <mesh position={[0, 0, .065]}><boxGeometry args={[.018, .035, .15]} /><meshStandardMaterial color="#d9bc69" metalness={.7} roughness={.25} /></mesh>
            <mesh position={[0, -.055, .145]}><torusGeometry args={[.046, .012, 12, 24]} /><meshStandardMaterial color="#e6cb7c" metalness={.65} roughness={.3} /></mesh>
            <mesh position={[.014, 0, .025]}><boxGeometry args={[.015, .018, .04]} /><meshStandardMaterial color="#bba361" /></mesh>
        </group>
        <Html portal={consoleTarget} wrapperClass="cabinet-dom-section console-gestures" calculatePosition={() => [0, 0]}>
            <section className="cabinet-gesture-controls" aria-label="柜门储能钥匙挂牌操作">
                <h3>柜门、储能与安全措施</h3>
                <p className="console-note">{moving ? '钥匙实体移动中，请观察特写' : mode === 'tray' ? '钥匙在收管区（归属见钥匙列表）' : mode === 'seated' ? '钥匙已对位，尚未旋转确认' : mode === 'release' ? '钥匙保持可拔出姿态' : '钥匙保持启用姿态'}</p>
                <div className="cabinet-gesture-group">
                    <h4>柜门与储能</h4>
                    <button disabled={paused || rackInserted || g.pulled} onClick={() => update({ ...g, door: !g.door, keyStage: 'idle', lockPrepared: false })}>{g.door ? '收拢教学柜门' : '展开教学柜门'}</button>
                    <p className="console-note">储能手柄：{charged ? '已储能' : `${g.strokes}/${spec.chargeStrokes} 次教学往复`}</p>
                    <div className="cabinet-button-grid">
                        <button disabled={lockedOut || rackInserted || charged || g.pulled} onClick={() => pump('pull')}>下压储能手柄</button>
                        <button disabled={lockedOut || !g.pulled} onClick={() => pump('return')}>手柄回程</button>
                    </div>
                    <p className="console-note">{spec.chargeStrokes} 次为教学往复参数</p>
                </div>
                {keys.length > 0 && <div className="cabinet-gesture-group">
                    <h4>钥匙联锁</h4>
                    <select aria-label="选择联锁钥匙" value={key?.keyId ?? ''} disabled={paused || moving || g.keyStage !== 'idle'} onChange={e => update({ ...g, keyId: e.target.value })}>
                        {keys.map(k => <option key={k.keyId} value={k.keyId}>{k.keyId} · {k.location === deviceId ? '在本机' : k.location === 'OPERATOR' ? '随身' : `在 ${k.location}`}</option>)}
                    </select>
                    <div className="cabinet-button-grid">
                        <button disabled={lockedOut || rackInserted || !key || key.location !== 'OPERATOR' || g.keyStage !== 'idle'} onClick={() => update({ ...g, keyStage: 'seated' })}>钥匙对位插入</button>
                        <button disabled={lockedOut || g.keyStage !== 'seated'} onClick={() => keyAction('KEY_INSERT')}>旋转钥匙并确认就位</button>
                        <button disabled={lockedOut || !inserted || state.contact !== 'OPEN' || g.keyStage !== 'idle'} onClick={() => update({ ...g, keyStage: 'release' })}>转动钥匙至拔出位置</button>
                        <button disabled={lockedOut || !inserted || g.keyStage !== 'release'} onClick={() => keyAction('KEY_REMOVE')}>拔出并收管钥匙</button>
                    </div>
                    <p className="console-note">钥匙手势：{g.keyStage === 'seated' ? '已对位，等待旋转确认' : g.keyStage === 'release' ? '已转至拔出位置，等待收管' : '无未完成动作'}</p>
                </div>}
                {canLoto && <div className="cabinet-gesture-group">
                    <h4>挂牌与作业</h4>
                    {locked && <p className="console-note">挂牌作业：{lotoRecord?.workId ?? '预置教学挂牌'} · {lotoRecord?.ownerRole ?? '课程预置'}</p>}
                    <label className="cabinet-field">本次作业编号<input aria-label="本次作业编号" value={workId} disabled={paused} onChange={e => setWorkId(e.target.value)} /></label>
                    <label className="cabinet-field">责任角色<input aria-label="责任角色" value={ownerRole} disabled={paused} onChange={e => setOwnerRole(e.target.value)} /></label>
                    <button disabled={lockedOut || state.contact !== 'OPEN'} onClick={() => update({ ...g, lockPrepared: true })}>{locked ? '核对作业归属与摘牌条件' : '准备教学挂锁与警示牌'}</button>
                    <button disabled={lockedOut || !g.lockPrepared || !workId.trim() || !ownerRole.trim()} onClick={() => {
                        const result = act({ type: locked ? 'LOTO_TAG_OFF' : 'LOTO_TAG_ON', deviceId, payload: {workId:workId.trim(),role:ownerRole.trim(),reason:'倒闸教学作业'} });
                        if (result.success) update({ ...g, lockPrepared: false });
                    }}>{locked ? '解除本次作业挂牌' : '挂锁挂牌并确认'}</button>
                </div>}
                <button className="cabinet-gesture-cancel" disabled={paused || moving} onClick={() => update({ ...g, pulled: false, strokes: 0, keyStage: 'idle', lockPrepared: false })}>取消未完成手势</button>
                <p className="cabinet-gesture-feedback" role="status">上次操作反馈：{message || '部分手势可取消；已确认的设备状态须通过对应动作恢复。'}</p>
            </section>
        </Html>
    </group>;
}
