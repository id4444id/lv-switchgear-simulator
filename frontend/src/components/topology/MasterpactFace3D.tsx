import { devicePresentation } from '../../config/devicePresentation';
/** 外观参考本地刀闸.jpg；标签为面板图形，不把照片上的瞬时读数作为仿真状态。 */
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { getSimBridge } from '../../bridge';
import { micrologicView } from '../../hooks/micrologicView';
import { buildDeviceView } from '../../config/deviceView';
import type { BreakerState } from '../../types';

export function Label({ text, at, size, background = '#31383c', color = '#edf0e9' }: {
    text: string; at: [number, number, number]; size: [number, number]; background?: string; color?: string;
}) {
    const [width, height] = size;
    const texture = useMemo(() => {
        const canvas = document.createElement('canvas'); canvas.width = 512; canvas.height = Math.max(64, Math.min(2048, Math.round(512 * height / width)));
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = background; ctx.fillRect(0, 0, canvas.width, canvas.height);
        const lines = text.replace(/\\n/g, '\n').split('\n');
        ctx.font = '600 100px Arial';
        const measured = Math.max(...lines.map(line => ctx.measureText(line).width), 1);
        const font = Math.min((canvas.height - 12) / lines.length / 1.22, 100 * 488 / measured);
        ctx.font = `600 ${font}px Arial`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = color;
        lines.forEach((line, i) => ctx.fillText(line, 256, canvas.height / 2 + (i - (lines.length - 1) / 2) * font * 1.2, 488));
        const map = new THREE.CanvasTexture(canvas); map.colorSpace = THREE.SRGBColorSpace; return map;
    }, [text, background, color, width, height]);
    useEffect(() => () => texture.dispose(), [texture]);
    return <mesh position={at}><planeGeometry args={size} /><meshBasicMaterial map={texture} toneMapped={false} /></mesh>;
}
function Box({ at, size, color, roughness = .68 }: { at: [number, number, number]; size: [number, number, number]; color: string; roughness?: number }) {
    return <mesh position={at} castShadow receiveShadow><boxGeometry args={size} /><meshStandardMaterial color={color} metalness={.22} roughness={roughness} /></mesh>;
}
export function MasterpactFace3D({ deviceId, state, bodyDepth, readyToClose, offRef, onRef, chargeRef, statusRef, rootRef, onOpen, onClose, onChargeDown, onChargeMove, onChargeCancel, onChargeUp, onReset, onProtectionReset }: {
    deviceId: string;
    bodyDepth?: React.RefObject<number>;
    state: BreakerState; readyToClose: boolean; onProtectionReset: () => void;
    offRef: React.RefObject<THREE.Mesh | null>; onRef: React.RefObject<THREE.Mesh | null>; chargeRef: React.RefObject<THREE.Mesh | null>;
    statusRef: React.RefObject<THREE.Mesh | null>; rootRef: React.RefObject<THREE.Group | null>;
    onOpen: () => void; onClose: () => void; onChargeDown: (event: ThreeEvent<PointerEvent>) => void;
    onChargeMove: (event: ThreeEvent<PointerEvent>) => void; onChargeCancel: (event: ThreeEvent<PointerEvent>) => void;
    onChargeUp: (event: ThreeEvent<PointerEvent>) => void; onReset: () => void;
}) {
    const meter = micrologicView(deviceId);
    const presentation = devicePresentation(deviceId);
    const indicators = buildDeviceView({ kind: 'ACB_DRAWOUT', state, closeAllowed: readyToClose,
        displayPower: meter.deviceView.displayPower, busEnergized: meter.busEnergized,
        faultActive: meter.deviceView.faultActive, identity: meter.deviceView.identity ?? undefined });
    const charged = indicators.charged;
    const drawerText = state.pos === 'CONNECTED' ? '连接位' : state.pos === 'TEST' ? '试验位' : '分离/退出位';
    const drawerColor = state.pos === 'CONNECTED' ? '#22c55e' : state.pos === 'TEST' ? '#f59e0b' : '#ef4444';
    const drawerMark = state.pos === 'CONNECTED' ? '连' : state.pos === 'TEST' ? '试' : '分';
    const body = useRef<THREE.Group>(null);
    const reset = useRef<THREE.Mesh>(null);
    const resetPress = useRef(0);
    const [readyOpen, setReadyOpen] = useState(false);
    // 自动示范和手动操作都可能改变触头；按钮按压演出由状态变化触发，不依赖点击来源。
    const pressPulse = useRef(0), pressedButton = useRef<'off' | 'on' | null>(null), lastContact = useRef(state.contact);
    useEffect(() => {
        if (lastContact.current !== state.contact) {
            pressedButton.current = state.contact === 'OPEN' ? 'off' : 'on';
            pressPulse.current = 1;
        }
        lastContact.current = state.contact;
    }, [state.contact]);
    const chargeGeometry = useMemo(() => new THREE.BoxGeometry(.026, .17, .045).translate(0, -.085, 0), []);
    useEffect(() => () => chargeGeometry.dispose(), [chargeGeometry]);
    useFrame((_, delta) => {
        if (getSimBridge().isPaused()) return;
        if (body.current) body.current.position.z = bodyDepth?.current ?? 0;
        if (reset.current) {
            const base = indicators.resetRaised ? .17 : .125;
            if (resetPress.current > 0) {
                resetPress.current = Math.max(0, resetPress.current - delta * 4);
                const press = Math.sin((1 - resetPress.current) * Math.PI) * .035;
                reset.current.position.z = Math.max(.085, base - press);
            } else {
                reset.current.position.z += (base - reset.current.position.z) * Math.min(1, delta * 8);
            }
        }
        /* eslint-disable react-hooks/immutability -- useFrame 内按帧写入按钮 mesh 的按压位移，与既有本体/Reset 动画相同 */
        if (pressPulse.current > 0) {
            pressPulse.current = Math.max(0, pressPulse.current - delta * 3);
            const depth = Math.sin((1 - pressPulse.current) * Math.PI) * .018;
            const pressed = pressedButton.current === 'off' ? offRef.current : pressedButton.current === 'on' ? onRef.current : null;
            if (pressed) pressed.position.z = .145 - depth;
            if (pressPulse.current === 0) {
                if (offRef.current) offRef.current.position.z = .145;
                if (onRef.current) onRef.current.position.z = .145;
                pressedButton.current = null;
            }
        }
        /* eslint-enable react-hooks/immutability */
    });
    return <group ref={rootRef} position={[0, 1.12, .14]}>
        <Box at={[0, 0, -.04]} size={[1.16, 1.38, .15]} color="#343c42" />

        {/* 抽架外框、接缝和固定螺钉 */}
        {[-1, 1].map(side => <group key={side}>
            <Box at={[side * .56, 0, .055]} size={[.035, 1.36, .05]} color="#252b30" />
            <Box at={[0, side * .67, .055]} size={[1.15, .035, .05]} color="#293036" />
            {[-.6, .6].map(y => <mesh key={y} position={[side * .555, y, .087]} rotation={[Math.PI / 2, 0, 0]}>
                <cylinderGeometry args={[.014, .014, .009, 12]} /><meshStandardMaterial color="#11171b" metalness={.7} roughness={.3} />
            </mesh>)}
        </group>)}
        {/* 本体移动；抽架外框、螺钉、底部机架保持不动。 */}
        <group ref={body}>
        <Box at={[0, .05, -.02]} size={[1.05, 1.12, .20]} color="#4a5052" />
        {/* Micrologic 窄长控制模块 */}
        <Box at={[-.385, -.04, .1]} size={[.185, .76, .045]} color="#b5b4a4" />
        <Label text={presentation.tripUnit} at={[-.385, .3, .127]} size={[.174, .035]} background="#b5b4a4" color="#242a2b" />
        <Box at={[-.385, .2, .131]} size={[.15, .11, .016]} color="#67765c" />
        <Label text={meter.summary} at={[-.385, .2, .142]} size={[.12, .07]} background="#71816a" color="#253127" />
        <Label text="N   1   2   3\nA   B   C" at={[-.385, .09, .128]} size={[.15, .07]} background="#353c3b" />
        {[-1, 0, 1].map(i => <Box key={i} at={[-.385 + i * .045, -.025, .133]} size={[.018, .12, .009]} color="#596463" />)}
        <mesh position={[-.34, -.14, .135]} onClick={event => { event.stopPropagation(); onProtectionReset(); }}><boxGeometry args={[.035, .033, .012]} /><meshStandardMaterial color="#273035" /></mesh>
        <mesh position={[-.29, -.12, .135]}><sphereGeometry args={[.006, 12, 12]} /><meshStandardMaterial color={indicators.protection ? '#ef4444' : '#3d433e'} emissive={indicators.protection ? '#ef4444' : '#000'} emissiveIntensity={indicators.protection ? .55 : 0} /></mesh>
        <Label text="PROT" at={[-.34, -.168, .135]} size={[.05, .02]} background="#273035" color={indicators.protection ? '#fca5a5' : '#94a3b8'} />
        <mesh position={[-.44, .274, .132]}><sphereGeometry args={[.006, 12, 12]} /><meshStandardMaterial color={indicators.protection || meter.indication ? '#e43d36' : '#3d433e'} emissive={indicators.protection || meter.indication ? '#e43d36' : '#000'} emissiveIntensity={.45} /></mesh>
        {[-.435,-.385].map((x,i) => <mesh key={x} position={[x, -.14, .135]} onClick={e => { e.stopPropagation(); getSimBridge().cabinetControl(deviceId, i ? 'METER_NEXT' : 'METER_PREV'); }}><boxGeometry args={[.033,.033,.012]} /><meshStandardMaterial color="#273035" /></mesh>)}
        <Label text="页−    页+    ↻" at={[-.385, -.14, .128]} size={[.16, .04]} background="#30383a" />
        <Box at={[-.385, -.22, .13]} size={[.16, .07, .012]} color="#a8342c" />
        <Label text="SETTING / TEST" at={[-.385, -.22, .14]} size={[.15, .04]} background="#a8342c" />
        {[-1, 0, 1].map(i => <mesh key={i} position={[-.385 + i * .048, -.3, .14]} rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[.018, .018, .012, 12]} /><meshStandardMaterial color="#5d8d9b" /></mesh>)}
        <Label text="H1" at={[-.385, -.39, .128]} size={[.16, .045]} background="#b5b4a4" color="#343a3a" />
        {/* Reset 与钥匙座（钥匙由独立交互组件展示） */}
        <mesh ref={reset} position={[-.48, .405, .125]} onClick={e => { e.stopPropagation(); resetPress.current = 1; onReset(); }}
            onPointerOver={e => { e.stopPropagation(); document.body.style.cursor = 'pointer'; }}
            onPointerOut={() => { document.body.style.cursor = 'auto'; }} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[.014, .014, .02, 16]} /><meshStandardMaterial color={indicators.resetRaised ? '#ec302e' : '#9c2625'} emissive={indicators.resetRaised ? '#7f1d1d' : '#000'} emissiveIntensity={indicators.resetRaised ? .5 : 0} />
        </mesh>
        <Label text="Reset" at={[-.435, .405, .115]} size={[.055, .025]} />
        <Label text="机械" at={[-.435, .382, .115]} size={[.05, .018]} background="#5b1f1f" color="#fecaca" />
        {indicators.resetRaised && <Label text="TRIP 待复位" at={[-.37, .47, .12]} size={[.17, .035]} background="#7f1d1d" color="#fecaca" />}
        <Box at={[-.215, .315, .105]} size={[.13, .28, .06]} color="#20282c" />
        {/* 中央横排 Push OFF / Push ON */}
        <Box at={[.055, .225, .105]} size={[.37, .12, .045]} color="#1b2328" />
        <mesh ref={offRef} position={[-.055, .225, .145]} onClick={e => { e.stopPropagation(); onOpen(); }}>
            <boxGeometry args={[.11, .105, .035]} /><meshStandardMaterial color="#dd3827" roughness={.45} />
            <Label text="O" at={[0, .015, .018]} size={[.10, .065]} background="#dc3526" /><Label text="Push OFF" at={[0, -.035, .018]} size={[.10, .022]} background="#dc3526" />
        </mesh>
        <mesh ref={onRef} position={[.17, .225, .145]} onClick={e => { e.stopPropagation(); onClose(); }}>
            <boxGeometry args={[.105, .105, .035]} /><meshStandardMaterial color="#1c2327" roughness={.4} />
            <Label text="I" at={[0, .015, .018]} size={[.095, .065]} background="#171d21" /><Label text="Push ON" at={[0, -.035, .018]} size={[.095, .022]} background="#171d21" />
        </mesh>
        {/* 分合与储能窗口完全读取当前内核状态 */}
        <mesh ref={statusRef} position={[-.05, .045, .11]}><boxGeometry args={[.115, .045, .01]} /><meshStandardMaterial color="#ccc9b2" /></mesh>
        <Label text={indicators.contactText} at={[-.05, .045, .12]} size={[.11, .04]} background="#ccc9b2" color="#262a29" />
        <Label text={indicators.spring} at={[.17, .045, .12]} size={[.115, .04]} background={charged ? '#d9ba65' : '#c8c5b1'} color="#242928" />
        <Label text={presentation.brandLabel} at={[.045, -.39, .11]} size={[.3, .05]} />
        {/* 顶部储能手柄 */}
        <Box at={[-.055, .47, .1]} size={[.1, .19, .035]} color="#20262a" />
        <mesh ref={chargeRef} geometry={chargeGeometry} position={[-.055, .555, .15]} onPointerDown={onChargeDown} onPointerMove={onChargeMove} onPointerUp={onChargeUp} onPointerCancel={onChargeCancel} onLostPointerCapture={onChargeCancel}>
            <meshStandardMaterial color="#9da5a4" metalness={.55} roughness={.3} />
        </mesh>
        {/* 右侧竖向提柄与参考铭牌 */}
        <Box at={[.3, .025, .12]} size={[.065, 1.01, .09]} color="#151b20" roughness={.42} />
        <Box at={[.445, -.13, .11]} size={[.17, .66, .02]} color="#3b4a54" />
        <Label text={[presentation.family, presentation.model, ...presentation.specs.map(([k,v]) => `${k} ${v}`), presentation.nameplateLabel].join('\n')} at={[.445, -.085, .125]} size={[.164, .48]} background="#3b4a54" />
        <Box at={[.445, -.42, .125]} size={[.15, .07, .008]} color="#2d3942" />
        </group>
        <Box at={[-.37, -.74, .1]} size={[.3, .12, .05]} color="#3b4448" />
        <Box at={[.15, -.74, .1]} size={[.2, .12, .035]} color="#363f42" />
        <Label text={indicators.positionEnglish} at={[.15, -.74, .121]} size={[.18, .055]} />
        {/* 底部抽架位置小孔：工作位 / 试验位 / 分离位（分离位用于检修隔离） */}
        <group position={[.44, -.74, .13]}>
            <mesh rotation={[Math.PI / 2, 0, 0]}><cylinderGeometry args={[.052, .052, .035, 24]} /><meshStandardMaterial color="#0d1418" metalness={.65} roughness={.28} /></mesh>
            <mesh position={[0, 0, .02]}><circleGeometry args={[.041, 24]} /><meshBasicMaterial color={drawerColor} /></mesh>
            <Label text={drawerMark} at={[0, 0, .022]} size={[.07, .032]} background={drawerColor} color="#101414" />
        </group>
        <Label text={drawerText} at={[.44, -.80, .13]} size={[.22, .04]} background="#0f1720" color={drawerColor} />

        {/* 位置触点 CE/CT/CD：与位置文字分开显示，避免只看文字不看触点。 */}
        <group position={[.15, -.52, .13]}>
            <Label text="位置触点" at={[-.02, .035, 0]} size={[.16, .022]} background="#0f1720" color="#94a3b8" />
            {(['CE', 'CT', 'CD'] as const).map((contact, index) => {
                const on = indicators.positionContacts?.[contact] === true;
                const x = -.08 + index * .08;
                return <group key={contact} position={[x, 0, 0]}>
                    <mesh position={[0, -.005, .006]}><circleGeometry args={[.009, 16]} /><meshStandardMaterial color={on ? '#22c55e' : '#3a4247'} emissive={on ? '#22c55e' : '#000'} emissiveIntensity={on ? .65 : 0} /></mesh>
                    <Label text={contact} at={[0, -.035, .006]} size={[.035, .018]} background="#0f1720" color={on ? '#86efac' : '#94a3b8'} />
                </group>;
            })}
            {!indicators.positionContacts && <Label text="触点未知" at={[0, -.06, .006]} size={[.08, .018]} background="#0f1720" color="#fca5a5" />}
        </group>

        {/* READY/NOT READY 徽标与原因列表：解释“为什么不能合”，而不是只显示红点。 */}
        <mesh position={[.17, .11, .128]} onClick={event => { event.stopPropagation(); setReadyOpen(open => !open); }}>
            <boxGeometry args={[.16, .04, .008]} />
            <meshStandardMaterial color={indicators.ready ? '#14532d' : indicators.readinessKnown ? '#7f1d1d' : '#334155'} />
        </mesh>
        <Label text={indicators.ready ? 'READY' : indicators.readinessKnown ? 'NOT READY' : '就绪未知'}
            at={[.17, .11, .136]} size={[.16, .034]}
            background={indicators.ready ? '#14532d' : indicators.readinessKnown ? '#7f1d1d' : '#334155'}
            color={indicators.ready ? '#86efac' : indicators.readinessKnown ? '#fecaca' : '#cbd5e1'} />
        {readyOpen && <Html position={[.26, .24, .26]} center style={{ pointerEvents: 'auto' }} zIndexRange={[30, 0]}>
            <div data-testid="breaker-ready-reasons" data-ready-state={indicators.ready ? 'READY' : indicators.readinessKnown ? 'NOT_READY' : 'UNKNOWN'}
                style={{ minWidth: 180, maxWidth: 240, padding: '8px 10px', borderRadius: 6, background: '#0b1b2aee', border: `1px solid ${indicators.ready ? '#22c55e' : '#ef4444'}`, color: '#e2e8f0', fontSize: 11, lineHeight: 1.45, boxShadow: '0 8px 24px #02061788' }}>
                <strong style={{ display: 'block', marginBottom: 4, color: indicators.ready ? '#86efac' : '#fecaca' }}>
                    {indicators.ready ? '可合闸：条件满足' : indicators.readinessKnown ? '未就绪原因' : '就绪条件未核对'}
                </strong>
                {!indicators.ready && indicators.readinessKnown && <ul style={{ margin: '2px 0 0 16px', padding: 0 }}>
                    {(indicators.readyReasons.length ? indicators.readyReasons : ['联锁或课程条件未满足']).slice(0, 5).map(reason => <li key={reason}>{reason}</li>)}
                </ul>}
                <span style={{ display: 'block', marginTop: 5, color: '#94a3b8' }}>点击徽标收起；复位不等于故障已清除。</span>
            </div>
        </Html>}
    </group>;
}
