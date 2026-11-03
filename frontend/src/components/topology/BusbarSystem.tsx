/**
 * 母线系统渲染组件
 * 从 SubstationScene3D 拆分
 */

import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { Label3D } from './cabinets/Label3D';
import { COLORS } from '../../config';

// ============ 类型 ============
export interface BusbarProps {
    position: [number, number, number];
    length: number;
    label: string;
    energized: boolean;
    source: string | null;
}

// ============ 母线组件 ============
export function Busbar({ position, length, label, energized, source }: BusbarProps) {
    const ref = useRef<THREE.Mesh>(null);
    const color = energized ? (source === 'GEN' ? '#ef4444' : COLORS.busbar) : '#555';

    useFrame((s) => {
        if (ref.current && energized) {
            (ref.current.material as THREE.MeshStandardMaterial).emissiveIntensity =
                0.2 + Math.sin(s.clock.elapsedTime * 2) * 0.08;
        }
    });

    return (
        <group position={position}>
            <mesh ref={ref}>
                <boxGeometry args={[length, 0.06, 0.1]} />
                <meshStandardMaterial
                    color={color}
                    metalness={0.8}
                    roughness={0.2}
                    emissive={energized ? color : '#000'}
                    emissiveIntensity={0.2}
                />
            </mesh>
            <Label3D position={[0, 0.15, 0]} text={label} size="md" />
        </group>
    );
}

export default Busbar;
