/**
 * 电容补偿柜组件
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { COLORS, type SimpleCabinetProps } from './types';
import { Label3D } from './Label3D';

export function CapacitorCabinet({ position, deviceId, label, isSelected, onClick, isCurrentStep, teachingVisual }: SimpleCabinetProps) {
    const [hovered, setHovered] = useState(false);
    const h = 2.0;
    const visual = teachingVisual && (teachingVisual.kind === 'CAPACITOR_OFF' || teachingVisual.kind === 'CAPACITOR_ON') ? teachingVisual : null;
    const busMatch = !!visual?.busId && visual.busId === `BUS${deviceId.charAt(0)}`;
    const active = !!visual && (visual.deviceId === deviceId || busMatch);
    const capacitorOn = active && visual?.kind === 'CAPACITOR_ON';
    const handleRef = useRef<THREE.Mesh>(null);
    const lampRef = useRef<THREE.Mesh>(null);
    const capacitorMaterial = useMemo(() => new THREE.MeshStandardMaterial({ color: '#4ade80', metalness: .3, roughness: .6, emissive: '#22c55e', emissiveIntensity: .08 }), []);
    useEffect(() => () => capacitorMaterial.dispose(), [capacitorMaterial]);
    /* eslint-disable react-hooks/immutability -- 教学投切动画按帧写材质，不冒充一次电气状态 */
    useFrame((_, delta) => {
        const target = active ? (capacitorOn ? -.55 : .55) : 0;
        if (handleRef.current) handleRef.current.rotation.z += (target - handleRef.current.rotation.z) * Math.min(1, delta * 6);
        const lamp = lampRef.current?.material as THREE.MeshStandardMaterial | undefined;
        if (lamp) {
            const color = active ? (capacitorOn ? '#22c55e' : '#ef4444') : '#64748b';
            lamp.color.set(color); lamp.emissive.set(color); lamp.emissiveIntensity = active ? .8 : .15;
        }
        capacitorMaterial.emissiveIntensity = capacitorOn ? .55 : active ? .04 : .08;
    });
    /* eslint-enable react-hooks/immutability */

    return (
        <group position={position} onClick={(e) => { e.stopPropagation(); onClick(); }}
            onPointerOver={() => setHovered(true)} onPointerOut={() => setHovered(false)}>

            {isCurrentStep && <mesh position={[0, h / 2, 0]}><boxGeometry args={[.97, h + .12, .57]} /><meshBasicMaterial color="#fbbf24" transparent opacity={.12} side={THREE.BackSide} /></mesh>}

            {/* 柜体 */}
            <mesh castShadow position={[0, h / 2, 0]}>
                <boxGeometry args={[0.85, h, 0.45]} />
                <meshStandardMaterial color={isSelected ? '#ccc' : hovered ? '#ddd' : COLORS.cabinet} />
            </mesh>

            {/* 顶条 - 绿色表示电容补偿 */}
            <mesh position={[0, h + 0.02, 0]}>
                <boxGeometry args={[0.85, 0.04, 0.47]} />
                <meshStandardMaterial color="#16a34a" />
            </mesh>

            {/* 电容器组视觉效果 - 3排圆柱 */}
            {[0.5, 1.0, 1.5].map((y, row) => (
                <group key={row}>
                    {[-0.2, 0, 0.2].map((x, col) => (
                        <mesh key={col} position={[x, y, 0.15]} material={capacitorMaterial}>
                            <cylinderGeometry args={[0.06, 0.06, 0.25, 12]} />
                        </mesh>
                    ))}
                </group>
            ))}

            {/* 电容柜操作手柄与投切指示灯：只随教学可视化动，不写电气状态 */}
            <mesh ref={handleRef} position={[0, 1.35, .26]} rotation={[0, 0, 0]}>
                <boxGeometry args={[.06, .22, .04]} /><meshStandardMaterial color="#d3b76a" metalness={.45} roughness={.35} />
            </mesh>
            <mesh position={[0, 1.35, .24]}><circleGeometry args={[.07, 20]} /><meshStandardMaterial color="#263849" /></mesh>
            <mesh ref={lampRef} position={[.24, 1.7, .24]}><sphereGeometry args={[.025, 12, 12]} /><meshStandardMaterial color="#64748b" emissive="#000" emissiveIntensity={.15} /></mesh>
            <Label3D position={[0, 1.55, .26]} text={active ? (capacitorOn ? '电容投入' : '电容退出') : '无功补偿'} color={active ? (capacitorOn ? '#86efac' : '#fca5a5') : '#94a3b8'} size="sm" />

            {/* 控制器面板 */}
            <mesh position={[0, 1.75, 0.23]}>
                <boxGeometry args={[0.3, 0.15, 0.02]} />
                <meshStandardMaterial color="#1e293b" emissive="#22c55e" emissiveIntensity={0.3} />
            </mesh>

            <Label3D position={[0, h + 0.15, 0]} text={deviceId} color="#fff" size="sm" />
            <Label3D position={[0, h + 0.3, 0]} text={label || '电容补偿'} color="#4ade80" size="sm" />
        </group>
    );
}
