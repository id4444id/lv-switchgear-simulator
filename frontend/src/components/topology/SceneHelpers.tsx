/**
 * 场景辅助组件
 * 从 SubstationScene3D 拆分的辅助渲染组件
 */

import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';

// ============ 象限标签 ============
export interface QuadrantLabelProps {
    position: [number, number, number];
    text: string;
    color: string;
}

export function QuadrantLabel({ position, text, color }: QuadrantLabelProps) {
    return (
        <Html position={position} center>
            <div className="room-zone-label" style={{
                color,
                whiteSpace: 'nowrap',
                fontSize: '14px',
                fontWeight: 700,
                textShadow: '0 2px 4px rgba(0,0,0,0.6)',
                background: 'rgba(0,0,0,0.4)',
                padding: '3px 10px',
                borderRadius: '5px',
            }}>{text}</div>
        </Html>
    );
}

// ============ 引导箭头 ============
export interface GuideArrowProps {
    targetPosition: [number, number, number];
    text: string;
    showLabel?: boolean;
}

export function GuideArrow({ targetPosition, text, showLabel = true }: GuideArrowProps) {
    const ref = useRef<THREE.Group>(null);

    useFrame((s) => {
        if (ref.current) {
            ref.current.position.y = targetPosition[1] + 2.5 + Math.sin(s.clock.elapsedTime * 3) * 0.1;
        }
    });

    return (
        <group ref={ref} position={[targetPosition[0], targetPosition[1] + 2.5, targetPosition[2]]}>
            <mesh rotation={[0, 0, Math.PI]}>
                <coneGeometry args={[0.08, 0.25, 8]} />
                <meshStandardMaterial color="#fbbf24" emissive="#f59e0b" emissiveIntensity={1} />
            </mesh>
            {showLabel && <Html position={[0, 0.6, 0]} center>
                <div style={{
                    background: 'linear-gradient(135deg, #f59e0b, #d97706)',
                    color: '#000',
                    padding: '2px 7px',
                    borderRadius: '8px',
                    fontWeight: 700,
                    fontSize: '9px',
                    whiteSpace: 'nowrap'
                }}>
                    👆 {text}
                </div>
            </Html>}
        </group>
    );
}

// ============ 地面 ============
export function Floor({ simple = false }: { simple?: boolean }) {
    return (
        <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[50, 40]} />
            {simple?<meshLambertMaterial color="#243447" />:<meshStandardMaterial color="#243447" metalness={0.1} roughness={0.7} />}
        </mesh>
    );
}

// ============ 灯光 ============
export function Lighting({ shadows = true, simple = false }: { shadows?: boolean; simple?: boolean }) {
    return (
        <>
            <ambientLight intensity={0.7} />
            <directionalLight position={[15, 25, 10]} intensity={0.8} castShadow={shadows} />
            {!simple&&<><pointLight position={[-15, 8, -12]} intensity={0.2} color="#93c5fd" />
            <pointLight position={[15, 8, 12]} intensity={0.2} color="#fef3c7" /></>}
        </>
    );
}
