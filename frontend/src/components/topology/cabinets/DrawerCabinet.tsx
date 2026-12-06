/**
 * 抽屉柜组件 - 馈线柜
 */

import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Matrix4, type InstancedMesh } from 'three';
import { COLORS, type DrawerCabinetProps } from './types';
import { Label3D } from './Label3D';

/** Same row geometry and materials, batched inside the original cabinet hit/hover group. */
const DrawerRows = memo(function DrawerRows({ rows, rowHeight, shed }: { rows: number; rowHeight: number; shed: boolean }) {
    const panels = useRef<InstancedMesh>(null);
    const active = useRef<InstancedMesh>(null);
    const inactive = useRef<InstancedMesh>(null);
    const activeCount = Math.ceil(rows * .7);
    useLayoutEffect(() => {
        const matrix = new Matrix4();
        for (let i = 0; i < rows; i++) {
            const y = .15 + i * rowHeight + rowHeight / 2;
            panels.current?.setMatrixAt(i, matrix.makeTranslation(0, y, .23));
            const mesh = i < activeCount ? active.current : inactive.current;
            mesh?.setMatrixAt(i < activeCount ? i : i - activeCount, matrix.makeTranslation(.28, y, .24));
        }
        for (const mesh of [panels.current, active.current, inactive.current]) {
            if (!mesh) continue;
            mesh.instanceMatrix.needsUpdate = true;
            mesh.computeBoundingSphere();
            mesh.computeBoundingBox();
        }
    }, [rows, rowHeight, activeCount]);
    /* eslint-disable react-hooks/immutability -- 逐帧/属性驱动的材质颜色不是 React state */
    useEffect(() => {
        const material = active.current?.material as import('three').MeshStandardMaterial | undefined;
        if (!material) return;
        material.color.set(shed ? '#ef4444' : '#22c55e');
        material.emissive.set(shed ? '#ef4444' : '#22c55e');
        material.emissiveIntensity = shed ? .7 : .4;
    }, [shed]);
    /* eslint-enable react-hooks/immutability */
    return <group>
        <instancedMesh ref={panels} args={[undefined, undefined, rows]}>
            <boxGeometry args={[.78, rowHeight - .02, .01]} />
            <meshStandardMaterial color="#d4d0c8" />
        </instancedMesh>
        {activeCount > 0 && <instancedMesh ref={active} args={[undefined, undefined, activeCount]}>
            <sphereGeometry args={[.015, 8, 8]} />
            <meshStandardMaterial color="#22c55e" emissive="#22c55e" emissiveIntensity={.4} />
        </instancedMesh>}
        {rows > activeCount && <instancedMesh ref={inactive} args={[undefined, undefined, rows - activeCount]}>
            <sphereGeometry args={[.015, 8, 8]} />
            <meshStandardMaterial color="#64748b" emissive="#000" emissiveIntensity={.4} />
        </instancedMesh>}
    </group>;
});

export function DrawerCabinet({ position, deviceId, drawerCount, label, isSelected, onClick, isCurrentStep, teachingVisual }: DrawerCabinetProps) {
    const [hovered, setHovered] = useState(false);
    const h = 2.0;
    const displayRows = Math.max(Math.min(drawerCount, 10), 1);
    const rowHeight = (h - 0.3) / displayRows;
    const visual = teachingVisual && (teachingVisual.kind === 'DRAWER_SHED' || teachingVisual.kind === 'DRAWER_RESTORE') ? teachingVisual : null;
    const active = !!visual && visual.deviceId === deviceId;
    const shed = active && visual?.kind === 'DRAWER_SHED';

    return (
        <group position={position} onClick={(e) => { e.stopPropagation(); onClick(); }}
            onPointerOver={() => setHovered(true)} onPointerOut={() => setHovered(false)}>

            {isCurrentStep && <mesh position={[0, h / 2, 0]}><boxGeometry args={[.97, h + .12, .57]} /><meshBasicMaterial color="#fbbf24" transparent opacity={.12} side={2} /></mesh>}

            <mesh castShadow position={[0, h / 2, 0]}>
                <boxGeometry args={[0.85, h, 0.45]} />
                <meshStandardMaterial color={isSelected ? '#ccc' : hovered ? '#ddd' : COLORS.cabinet} />
            </mesh>

            <mesh position={[0, h + 0.02, 0]}>
                <boxGeometry args={[0.85, 0.04, 0.47]} />
                <meshStandardMaterial color="#475569" />
            </mesh>

            {/* Instance raycasts still bubble through this cabinet's original group. */}
            {drawerCount > 0 && <DrawerRows rows={displayRows} rowHeight={rowHeight} shed={shed} />}

            {active && <Label3D position={[0, 1.55, .27]} text={shed ? 'L2 切除' : 'L2 恢复'} color={shed ? '#fca5a5' : '#86efac'} size="sm" />}
            <Label3D position={[0, h + 0.15, 0]} text={deviceId} color="#fff" size="sm" />
            <Label3D position={[0, h + 0.3, 0]} text={label || `${drawerCount}回路`} color="#94a3b8" size="sm" />
        </group>
    );
}
