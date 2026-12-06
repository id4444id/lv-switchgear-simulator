import { useMemo } from 'react';
import { RoundedBox } from '@react-three/drei';
import * as THREE from 'three';

type Vec3 = [number, number, number];

interface PowerBus3DProps {
    start: Vec3;
    end: Vec3;
    live: boolean;
    conflict?: boolean;
    color?: string;
    deadColor?: string;
    thickness?: number;
}

/**
 * 简洁母线/联络线：一根圆角导体 + 轻微带电光晕。
 * 不画端法兰、分段接头、支柱或流动点；颜色仍只读内核状态。
 */
export function PowerBus3D({ start, end, live, conflict = false, color = '#06b6d4', deadColor = '#4b5563', thickness = .14 }: PowerBus3DProps) {
    const geometry = useMemo(() => {
        const a = new THREE.Vector3(...start), b = new THREE.Vector3(...end);
        const direction = b.clone().sub(a);
        const length = Math.max(.001, direction.length());
        const mid = a.clone().add(b).multiplyScalar(.5);
        const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), direction.normalize());
        return { length, mid, quaternion };
    }, [start, end]);
    const tone = conflict ? '#f59e0b' : live ? color : deadColor;
    return <group position={geometry.mid.toArray()} quaternion={geometry.quaternion}>
        {/* 光晕只给带电/冲突，避免失电线抢视线 */}
        {(live || conflict) && <mesh rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[thickness * 1.9, thickness * 1.9, geometry.length, 10, 1, true]} />
            <meshBasicMaterial color={tone} transparent opacity={.10} depthWrite={false} toneMapped={false} />
        </mesh>}
        <RoundedBox args={[geometry.length, thickness, thickness]} radius={thickness * .42} smoothness={2}>
            <meshStandardMaterial color={tone} emissive={tone} emissiveIntensity={live || conflict ? .55 : .08} metalness={.45} roughness={.35} transparent={!live} opacity={live ? 1 : .78} toneMapped={false} />
        </RoundedBox>
    </group>;
}

export default PowerBus3D;
