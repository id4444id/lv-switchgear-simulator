/**
 * InstancedDrawers - 抽屉高性能池化渲染
 * 
 * 使用 THREE.InstancedMesh 批量渲染抽屉格子
 * 将多个抽屉柜的格子合并为单个 draw call
 * 
 * 性能优势：
 * - 减少 draw calls 从 N*rows 到 1
 * - 减少 CPU -> GPU 数据传输
 * - 更好的 GPU 批处理
 */

import { useRef, useEffect } from 'react';
import * as THREE from 'three';

// 预定义材质
const DRAWER_MATERIAL = new THREE.MeshStandardMaterial({
    color: '#d4d0c8',
});

const LED_MATERIAL_ON = new THREE.MeshStandardMaterial({
    color: '#22c55e',
    emissive: '#22c55e',
    emissiveIntensity: 0.4,
});

// 预定义几何体
const DRAWER_GEOMETRY = new THREE.BoxGeometry(0.78, 0.15, 0.01);
const LED_GEOMETRY = new THREE.SphereGeometry(0.015, 8, 8);

export interface DrawerInstance {
    cabinetPosition: [number, number, number];
    drawerIndex: number;
    isActive: boolean;
}

export interface InstancedDrawersProps {
    /** 所有抽屉实例数据 */
    instances: DrawerInstance[];
    /** 每个抽屉的高度 */
    drawerHeight?: number;
    /** 基础Y偏移 */
    baseY?: number;
}

/**
 * 批量渲染抽屉格子
 * 所有抽屉柜的格子通过一个 InstancedMesh 渲染
 */
export function InstancedDrawers({
    instances,
    drawerHeight = 0.17,
    baseY = 0.15,
}: InstancedDrawersProps) {
    const drawerMeshRef = useRef<THREE.InstancedMesh>(null);
    const ledMeshRef = useRef<THREE.InstancedMesh>(null);

    const count = instances.length;

    // 计算变换矩阵
    useEffect(() => {
        if (!drawerMeshRef.current || !ledMeshRef.current) return;

        const drawerMatrix = new THREE.Matrix4();
        const ledMatrix = new THREE.Matrix4();

        instances.forEach((inst, i) => {
            const [cx, cy, cz] = inst.cabinetPosition;
            const y = baseY + inst.drawerIndex * drawerHeight + drawerHeight / 2;

            // 抽屉面板位置
            drawerMatrix.setPosition(cx, cy + y, cz + 0.23);
            drawerMeshRef.current!.setMatrixAt(i, drawerMatrix);

            // LED 灯位置
            ledMatrix.setPosition(cx + 0.28, cy + y, cz + 0.24);
            ledMeshRef.current!.setMatrixAt(i, ledMatrix);

            // 设置 LED 颜色
            ledMeshRef.current!.setColorAt?.(
                i,
                inst.isActive ? new THREE.Color('#22c55e') : new THREE.Color('#64748b')
            );
        });

        drawerMeshRef.current.instanceMatrix.needsUpdate = true;
        ledMeshRef.current.instanceMatrix.needsUpdate = true;
        if (ledMeshRef.current.instanceColor) {
            ledMeshRef.current.instanceColor.needsUpdate = true;
        }
    }, [instances, baseY, drawerHeight]);

    if (count === 0) return null;

    return (
        <group>
            {/* 抽屉面板 */}
            <instancedMesh
                ref={drawerMeshRef}
                args={[DRAWER_GEOMETRY, DRAWER_MATERIAL, count]}
                frustumCulled
            />

            {/* LED 指示灯 */}
            <instancedMesh
                ref={ledMeshRef}
                args={[LED_GEOMETRY, LED_MATERIAL_ON, count]}
                frustumCulled
            />
        </group>
    );
}

/**
 * 从柜体配置生成抽屉实例数据
 */
export function generateDrawerInstances(
    cabinets: Array<{
        position: [number, number, number];
        drawerCount: number;
        activeRatio?: number;
    }>
): DrawerInstance[] {
    const instances: DrawerInstance[] = [];

    cabinets.forEach(cab => {
        for (let i = 0; i < cab.drawerCount; i++) {
            instances.push({
                cabinetPosition: cab.position,
                drawerIndex: i,
                isActive: i < (cab.drawerCount * (cab.activeRatio ?? 0.7)),
            });
        }
    });

    return instances;
}

export default InstancedDrawers;
